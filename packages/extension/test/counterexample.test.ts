import { describe, expect, test } from 'vitest';
import { parseCounterexamples, renderCounterexamplesHtml } from '../src/extension/counterexample.js';

// Real nuXmv output for a model with an IVAR, an LTL (lasso) and an invariant counterexample.
const OUTPUT = `*** This is nuXmv 2.0.0
-- specification  F x = 3  is false
-- as demonstrated by the following execution sequence
Trace Description: LTL Counterexample
Trace Type: Counterexample
  -- Loop starts here
  -> State: 1.1 <-
    x = 0
    y = FALSE
  -> Input: 1.2 <-
    go = FALSE
  -> State: 1.2 <-
    y = TRUE
  -> Input: 1.3 <-
  -> State: 1.3 <-
    y = FALSE
-- specification AG x < 9  is true
-- invariant x < 2  is false
-- as demonstrated by the following execution sequence
Trace Description: AG alpha Counterexample
Trace Type: Counterexample
  -> State: 2.1 <-
    x = 0
    a.b[1] = TRUE
  -> State: 2.2 <-
    x = 1
-- the result of MIN [ x = 0 , x = 3 ]  is 3
`;

describe('counterexample parsing', () => {

    test('parses traces, inputs, loops, and stops at the next result line', () => {
        const [ltl, invar, ...rest] = parseCounterexamples(OUTPUT);
        expect(rest).toEqual([]);

        expect(ltl.property).toBe('-- specification  F x = 3  is false');
        expect(ltl.description).toBe('LTL Counterexample');
        expect(ltl.steps.map(s => [s.label, s.loopStart])).toEqual([['1.1', true], ['1.2', false], ['1.3', false]]);
        expect(Object.fromEntries(ltl.steps[0].state)).toEqual({ x: '0', y: 'FALSE' });
        expect(Object.fromEntries(ltl.steps[1].input)).toEqual({ go: 'FALSE' });
        expect(ltl.steps[2].input.size).toBe(0);

        expect(invar.property).toBe('-- invariant x < 2  is false');
        expect(invar.steps.map(s => s.label)).toEqual(['2.1', '2.2']);
        expect(invar.steps[0].state.get('a.b[1]')).toBe('TRUE');
    });

    test('renders carried-forward values, highlights changes, and escapes text', () => {
        const [ltl] = parseCounterexamples(OUTPUT);
        const html = renderCounterexamplesHtml([ltl], '<model>.smv');
        // y: FALSE, TRUE (changed), FALSE (changed); x carried forward unchanged
        expect(html).toContain('<tr class="state"><th>x</th><td class="">0</td><td class="">0</td><td class="">0</td></tr>');
        expect(html).toContain('<tr class="state"><th>y</th><td class="">FALSE</td><td class="changed">TRUE</td><td class="changed">FALSE</td></tr>');
        expect(html).toContain('<tr class="input"><th>go</th><td class=""></td><td class="">FALSE</td><td class="">FALSE</td></tr>');
        expect(html).toContain('↻ 1.1');
        expect(html).toContain('&lt;model&gt;.smv');
        expect(html).not.toContain('<model>');
    });
});
