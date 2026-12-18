# Machines: buildings that work

Every machine is one file here that exports one function. It returns blocks, it never touches a world.

```js
export function smelter(options = {}) {
    return {
        name: 'Smelter',
        size: [w, h, d],                 // x east, y up, z south, from 0. y=0 is the ground people walk on, below 0 is underground
        front: 'south',                  // the side people come in
        cells: [{ x, y, z, state: 'hopper[facing=east]', data: '{Items:[...]}' }],   // `state` is exactly what /setblock takes, `data` optional
        ports: { in: [x, y, z], out: [x, y, z] },   // where items or people enter and leave
        entities: [{ x, y, z, summon: 'minecraft:villager', data: '{...}' }],       // optional
        use: 'one or two sentences a player needs to use it',
    };
}
```

- Vanilla 1.21.6. Cells are placed with /setblock or /fill from the lowest layer up, things that hang on others last.
- The machine has to keep working when somebody walls it in: say in a comment which cells must stay open.
- Materials that only look nice come from `options.palette = { wall, floor, trim, glass, lamp, stairs, slab }` with quartz defaults.
- `tests/machine_<name>_test.mjs` proves it in a real world: items or riders go in, and come out where they should.
