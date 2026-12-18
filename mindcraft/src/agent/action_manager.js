import { trace } from '../utils/trace.js';
import { pauses } from './job.js';
import { beginRun, endRun } from './flightlog.js';

const CHECKIN_MS = Number(process.env.CHECKIN_MS || 200000);

export class ActionManager {
    constructor(agent) {
        this.agent = agent;
        this.executing = false;
        this.currentActionLabel = '';
        this.currentActionFn = null;
        this.timedout = false;
        this.resume_func = null;
        this.resume_name = '';
        this.last_action_time = 0;
        this.recent_action_counter = 0;
    }

    async resumeAction(actionFn, timeout) {
        return this._executeResume(actionFn, timeout);
    }

    async runAction(actionLabel, actionFn, { timeout, resume = false } = {}) {
        if (resume) {
            return this._executeResume(actionLabel, actionFn, timeout);
        } else {
            return this._executeAction(actionLabel, actionFn, timeout);
        }
    }

    async stop() {
        let run = null, asked, label, forced, abandoned;
        while (this.executing) {
            if (run !== this._abandon) { // another action can start while we wait for the first: it gets its own time to stop
                run = this._abandon;
                asked = Date.now();
                label = this.currentActionLabel;
                forced = abandoned = false;
                console.log('waiting for code to finish executing...');
            }
            const waited = Date.now() - asked;
            if (!forced && waited > 3000) {
                forced = true;
                this._forceRelease(label);
            }
            // still waiting for something that will never come: leave that action behind instead of leaving the game
            if (!abandoned && waited > 6000) {
                abandoned = true;
                trace('stop_abandoned', { action: label });
                run?.();
            }
            if (waited > 10000) this.agent.cleanKill('Code execution refused stop after 10 seconds. Killing process.');
            this.agent.requestInterrupt();
            // pathfinder.stop() only lands on the next path node, which never comes when the bot is stuck or swimming
            if (waited > 1000) this.agent.bot.pathfinder.setGoal(null);
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (forced) trace('stop_freed', { action: label, ms: Date.now() - asked });
    }

    // pathfinder.stop() waits for the next path node and window clicks wait for the server; both can wait forever
    _forceRelease(label) {
        const bot = this.agent.bot;
        const pf = bot.pathfinder;
        trace('stop_refused', { action: label, goal: pf.goal?.constructor?.name ?? null, moving: pf.isMoving(), mining: pf.isMining(),
            building: pf.isBuilding(), window: bot.currentWindow?.type ?? null, digging: bot.targetDigBlock?.name ?? null,
            using: !!bot.usingHeldItem, pos: String(bot.entity?.position), output: bot.output?.slice(-400) });
        pf.setGoal(null);
        bot.clearControlStates();
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
    }

    cancelResume() {
        this.resume_func = null;
        this.resume_name = null;
    }

    async _executeResume(actionLabel = null, actionFn = null, timeout = undefined) {
        const new_resume = actionFn != null;
        // a build of 90 minutes that a zombie interrupted went on with the standard 10
        if (new_resume) this.resume_timeout = timeout;
        else timeout ??= this.resume_timeout;
        if (new_resume) { // start new resume
            this.resume_func = actionFn;
            assert(actionLabel != null, 'actionLabel is required for new resume');
            this.resume_name = actionLabel;
        }
        if (this.resume_func != null && (this.agent.isIdle() || new_resume) && (!this.agent.self_prompter.isActive() || new_resume)) {
            this.currentActionLabel = this.resume_name;
            let res = await this._executeAction(this.resume_name, this.resume_func, timeout);
            this.currentActionLabel = '';
            return res;
        } else {
            return { success: false, message: null, interrupted: false, timedout: false };
        }
    }

    async _executeAction(actionLabel, actionFn, timeout = 10) {
        let TIMEOUT, CHECKIN, paused = false, start = null;
        try {
            if (this.last_action_time > 0) {
                let time_diff = Date.now() - this.last_action_time;
                if (time_diff < 20) {
                    this.recent_action_counter++;
                }
                else {
                    this.recent_action_counter = 0;
                }
                if (this.recent_action_counter > 3) {
                    console.warn('Fast action loop detected, cancelling resume.');
                    this.cancelResume(); // likely cause of repetition
                }
                if (this.recent_action_counter > 5) {
                    console.error('Infinite action loop detected, shutting down.');
                    this.agent.cleanKill('Infinite action loop detected, shutting down.');
                    return { success: false, message: 'Infinite action loop detected, shutting down.', interrupted: false, timedout: false };
                }
            }
            this.last_action_time = Date.now();
            console.log('executing code...\n');

            // a survival reflex is never interrupted by the model's command: they used to trade control until the 10 s timer killed the bot
            const isReflex = label => !!label && label.startsWith('mode:');
            if (!isReflex(actionLabel)) {
                const asked = Date.now();
                while (this.executing && isReflex(this.currentActionLabel)) {
                    if (Date.now() - asked > 20000)
                        return { success: false, message: `Not done: the bot is busy with ${this.currentActionLabel.slice(5)}. Try again after it finishes.`, interrupted: false, timedout: false };
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }

            // await current action to finish (executing=false), with 10 seconds timeout
            // also tell agent.bot to stop various actions
            if (this.executing) {
                console.log(`action "${actionLabel}" trying to interrupt current action "${this.currentActionLabel}"`);
                this.cutBy = actionLabel;
            }
            await this.stop();

            // clear bot logs and reset interrupt code
            this.agent.clearBotLogs();

            this.timedout = false; // once true it stayed true, for every action after it
            this.executing = true;
            this.cutBy = null;
            if (this.lastCut?.label === actionLabel) this.lastCut = null; // the bot reads it once, right after the cut
            start = beginRun(this.agent);
            this.currentActionLabel = actionLabel;
            this.currentActionFn = actionFn;

            // timeout in minutes
            if (timeout > 0) {
                TIMEOUT = this._startTimeout(timeout);
            }

            // the watchdog restarts a bot that has not thought for 5 minutes, and a long walk is not thinking: solo_15 was
            // restarted 10 times while it dug its way west. Stop the long ones in time and let the model say "go on"
            if (pauses(actionLabel)) CHECKIN = setTimeout(() => {
                paused = true;
                this.agent.requestInterrupt();
                this.agent.bot.pathfinder.setGoal(null);
            }, CHECKIN_MS);

            // start the action; stop() can walk away from it
            await Promise.race([Promise.resolve(actionFn()).catch(err => { if (!paused) throw err; }), new Promise(resolve => { this._abandon = resolve; })]);

            // mark action as finished + cleanup
            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);

            // get bot activity summary
            clearTimeout(CHECKIN);
            if (paused && this.cutBy) paused = false; // a reflex or a new command took over anyway
            if (paused) {
                const p = this.agent.bot.entity?.position, went = p && start.pos ? Math.round(p.distanceTo(start.pos)) : 0;
                this.agent.bot.output += `\nNot finished: paused after ${Math.round((Date.now() - start.t) / 1000)} seconds, ${went} blocks from where this began, now at (${p?.floored().x}, ${p?.floored().y}, ${p?.floored().z}). ${went >= 8 ? 'It is working: use the same command again to go on.' : 'That is little progress: use the same command again, or try another way.'}`;
                this.agent.bot.interrupt_code = false;
            }
            const raw = this.agent.bot.output;
            let output = this.getBotOutputSummary();
            let interrupted = this.agent.bot.interrupt_code;
            let timedout = this.timedout || paused;
            const by = interrupted ? this.cutBy || 'stopped' : null;
            endRun(this.agent, actionLabel, start, { output: raw, by, timedout });
            if (by) this.lastCut = { label: actionLabel, by, seconds: Math.round((Date.now() - start.t) / 1000), output: String(raw || '').trim().slice(-200) };
            this.agent.clearBotLogs();

            // if not interrupted and not generating, emit idle event
            if (!interrupted) {
                this.agent.bot.emit('idle');
            }

            // return action status report
            return { success: true, message: output, interrupted, timedout };
        } catch (err) {
            this.executing = false;
            this.currentActionLabel = '';
            this.currentActionFn = null;
            clearTimeout(TIMEOUT);
            clearTimeout(CHECKIN);
            this.cancelResume();
            console.error("Code execution triggered catch:", err);
            // Log the full stack trace
            console.error(err.stack);
            if (start) endRun(this.agent, actionLabel, start, { output: this.agent.bot.output, error: err, by: this.agent.bot.interrupt_code ? this.cutBy || 'stopped' : null });
            await this.stop();
            err = err.toString();

            let message = this.getBotOutputSummary() +
                '!!Code threw exception!!\n' +
                'Error: ' + err + '\n' +
                'Stack trace:\n' + err.stack+'\n';

            let interrupted = this.agent.bot.interrupt_code;
            this.agent.clearBotLogs();
            if (!interrupted) {
                this.agent.bot.emit('idle');
            }
            return { success: false, message, interrupted, timedout: false };
        }
    }

    getBotOutputSummary() {
        const { bot } = this.agent;
        if (bot.interrupt_code && !this.timedout) return '';
        let output = bot.output;
        const MAX_OUT = 500;
        if (output.length > MAX_OUT) {
            output = `Action output is very long (${output.length} chars) and has been shortened.\n
          First outputs:\n${output.substring(0, MAX_OUT / 2)}\n...skipping many lines.\nFinal outputs:\n ${output.substring(output.length - MAX_OUT / 2)}`;
        }
        else {
            output = 'Action output:\n' + output.toString();
        }
        bot.output = '';
        return output;
    }

    _startTimeout(TIMEOUT_MINS = 10) {
        return setTimeout(async () => {
            console.warn(`Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            this.timedout = true;
            this.agent.history.add('system', `Code execution timed out after ${TIMEOUT_MINS} minutes. Attempting force stop.`);
            await this.stop(); // last attempt to stop
        }, TIMEOUT_MINS * 60 * 1000);
    }

}