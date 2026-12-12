import { afterAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { clearDocuments, validationHelper } from 'langium/test';
import type { Diagnostic } from 'vscode-languageserver-types';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

const { NuXmv, shared } = createNuXmvServices(EmptyFileSystem);
const validate = validationHelper(NuXmv);

afterAll(async () => {
    await clearDocuments(shared);
});

async function diagnosticsOf(text: string): Promise<{ errors: string[], warnings: string[] }> {
    const result = await validate(text);
    const pick = (severity: number) => result.diagnostics
        .filter((diagnostic: Diagnostic) => diagnostic.severity === severity)
        .map((diagnostic: Diagnostic) => diagnostic.message);
    const errors = pick(1);
    const warnings = pick(2);
    await result.dispose();
    return { errors, warnings };
}

describe('nuXmv infinite-state types and literals', () => {

    test('accepts the example of figure 1.1 of the manual', async () => {
        const { errors } = await diagnosticsOf(`
            /-- Figure 1.1, with a
                multi-line comment --/
            MODULE main
            IVAR
              d : Real;
            VAR
              state : {s0, s1};
              res : Real;
            ASSIGN
              init(state) := s0;
              next(state) := case
                       state = s0 & res >= 0.10 : s1;
                       state = s1 & res >= 0.20 : s0;
                       TRUE : state;
              esac;
              next(res) := case
                       state = s0 & res < 0.10 : res + d;
                       state = s1 & res < 0.20 : res + d;
                       TRUE : 0.0;
              esac;
            INIT res >= 0.0
            TRANS (state = s0 -> (d >= 0 & d <= 0.01)) & (state = s1 -> (d >= 0 & d <= 0.02))
            INVARSPEC res <= 0.3;
        `);
        expect(errors).toEqual([]);
    });

    test('types real and integer arithmetic with implicit integer to real conversion', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR r : real; i : integer; b : boolean;
            ASSIGN
                init(r) := 1;
                init(i) := 1.5;
            INVAR r + i > 1.5e3 & r / 2 = f'1/2 & -r < 0 & i mod 2 = 0
            INVAR r mod 2 = 0
        `);
        expect(errors).toEqual([
            'Invalid initial assignment: cannot assign real to integer.',
            `Operator 'mod' requires integer or word operands, found real and integer.`
        ]);
    });
});

describe('nuXmv built-in functions', () => {

    test('accepts the documented built-in functions', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                r : real; i : integer; b : boolean;
                w : unsigned word[8]; s : signed word[8];
            INIT abs(r) < 1 & max(r, 2) > 0 & min(i, 3) = 1 & sin(r) = 0 & cos(r) = 0 & exp(r) > 0
            INIT tan(r) = 0 & ln(r) > 0 & pow(i, 2) >= 0 & asin(r) = 0 & acos(r) = 0 & atan(r) = 0 & sqrt(r) >= 0
            INIT floor(r) = i & pi > 3 & count(b, TRUE, FALSE) = 1
            INIT extend(w, 2) = 0ud10_0 & resize(w, 4) = 0ud4_0 & sizeof(w) = 8
            INIT signed(w) = s & unsigned(s) = w & uwconst(3, 8) = w & swconst(3, 8) = s
            INIT unsigned word[8](i) = w & signed word[8](i) = s
        `);
        expect(errors).toEqual([]);
    });

    test('checks arity and argument types of built-in functions', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR r : real; b : boolean; w : unsigned word[8]; s : signed word[8]; n : 0..3;
            INIT min(r) > 0
            INIT sin(b) = 0
            INIT count(n) = 1
            INIT extend(w, n) = w
            INIT signed(s) = s
            INIT unsigned word[8](b) = w
        `);
        expect(errors).toEqual([
            `'min' expects 2 arguments, found 1.`,
            'Argument 1 of \'sin\' must be an integer or real, found boolean.',
            'Argument 1 of \'count\' must be a boolean, found integer.',
            `The width argument of 'extend' must be an integer constant.`,
            `'signed' converts a unsigned word, found signed word[8].`,
            `'unsigned word[8]' converts an integer, found boolean.`
        ]);
    });

    test('keeps built-in function names usable as identifiers', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR count : 0..3; min : boolean; clock : boolean; max : {low, high};
            DEFINE READ := count + 1;
            INIT count = 0 & min & clock & max = low & READ = 1 & min(count, 2) = 0
        `);
        expect(errors).toEqual([]);
    });
});

describe('nuXmv arrays', () => {

    test('accepts word-arrays, int-arrays, READ, WRITE, CONSTARRAY and array DEFINEs', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                a : array word[4] of real;
                b : array integer of integer;
                c : 0..1;
                w : unsigned word[4];
            DEFINE
                d := [[1, 2], [3, 4]];
            INIT READ(b, 0) = 1 & b = WRITE(b, 1, 2) & b = CONSTARRAY(typeof(b), 0)
            INIT a = CONSTARRAY(array word[4] of real, 0.0) & READ(a, w) >= 0
            INIT d[c][1] = 2
        `);
        expect(errors).toEqual([]);
    });

    test('reports misuse of arrays', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                m : array 0..3 of boolean;
                b : array integer of integer;
                r : real;
            DEFINE
                bad := [[1, 2], [3]];
            INIT READ(m, 0)
            INIT READ(b, r) = 0
            INIT b = WRITE(b, 0, TRUE)
            INIT m = CONSTARRAY(typeof(m), FALSE)
            INIT b = CONSTARRAY(typeof(b), TRUE)
        `);
        expect(errors).toEqual([
            'Array expressions must be symmetrical: every dimension needs the same number of elements.',
            `'READ' requires a word-array or int-array; index ranged arrays with [ ].`,
            `Index of 'READ' must be an integer, found real.`,
            'Value of type boolean does not match element type integer.',
            'CONSTARRAY requires a word-array or int-array, found array.',
            'CONSTARRAY value of type boolean does not match element type integer.'
        ]);
    });
});

describe('nuXmv uninterpreted functions', () => {

    test('declares and calls functions', async () => {
        const { errors, warnings } = await diagnosticsOf(`
            MODULE main
            FUN
                f : real * real -> integer;
                g : integer -> unsigned word[32];
            VAR r : real; i : integer;
            INIT f(r, i) = 0 & g(i) = 0ud32_0
        `);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([]);
    });

    test('checks calls against the declaration', async () => {
        const { errors, warnings } = await diagnosticsOf(`
            MODULE main
            FUN
                f : real * real -> integer;
                e : {a, b} -> boolean;
            VAR r : real; b : boolean;
            INIT f(r) = 0
            INIT f(r, b) = 0
            INIT undeclared(r)
        `);
        expect(errors).toEqual([
            `Unknown function 'undeclared'. Declare it in a FUN section.`,
            `Function 'f' expects 2 arguments, found 1.`,
            `Argument 2 of 'f' must be real, found boolean.`
        ]);
        expect(warnings).toEqual(['nuXmv currently supports only boolean, real, integer and word[N] in function signatures.']);
    });
});

test('hints at case-sensitive temporal operators for unknown functions', async () => {
    const { errors } = await diagnosticsOf(`
        MODULE main
        VAR p : boolean;
        LTLSPEC g (p)
    `);
    expect(errors).toEqual([`Unknown function 'g'. Did you mean the temporal operator 'G'? Operators are case-sensitive.`]);
});

describe('nuXmv LTL extensions and parameter synthesis', () => {

    test('accepts bounded LTL operators, at-operators and PARSYNTH', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR p : boolean; q : boolean; x : 0..9;
            FROZENVAR k : 0..9;
            LTLSPEC G [0, 5] p
            LTLSPEC F [2, +oo) p & (p U [1, 3] q) & (p S [0, 2] q) & O [0, 2] q & H [1, 1] p
            LTLSPEC G (x @F p = 1 & (x at_last q) >= 0 & (x @O q) = x)
            PARSYNTH ps := { k | G x <= k };
            PARSYNTH ps2 := { k | SAT F x = k, MAX(k), MONOPOS };
        `);
        expect(errors).toEqual([]);
    });

    test('reports invalid bounds, at-operators and synthesis parameters', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR p : boolean; x : 0..9;
            LTLSPEC G [5, 2] p
            LTLSPEC F [x, 3] p
            LTLSPEC G (x @F x = 1)
            PARSYNTH ps := { x | G x <= 3 };
        `);
        expect(errors).toEqual([
            'Bounds of LTL operators must be non-negative and ordered.',
            'Bounds of LTL operators must be integer constants.',
            `Right-hand side of '@F' must be boolean, found integer.`,
            `Synthesis parameter 'x' must be a FROZENVAR of this module.`
        ]);
    });
});

describe('nuXmv timed transition systems', () => {

    test('accepts timed models', async () => {
        const { errors } = await diagnosticsOf(`
            @TIME_DOMAIN continuous
            MODULE main
            VAR
                c : clock;
                s : {a, b};
            INVAR s = a -> c <= 5
            URGENT s = b
            TRANS next(s) = b -> c >= 3
            LTLSPEC G (time_until(s = b) <= 5) & F [0, 2.5] s = b
            INVARSPEC time >= 0
        `);
        expect(errors).toEqual([]);
    });

    test('rejects timed constructs outside timed models', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR c : clock; s : boolean;
            URGENT s
            LTLSPEC G (time_since(s) <= 5)
            INVARSPEC time >= 0
        `);
        expect(errors).toEqual([
            'The clock type is only available in timed models (@TIME_DOMAIN continuous).',
            'URGENT is only available in timed models (@TIME_DOMAIN continuous).',
            `'time_since' is only available in timed models (@TIME_DOMAIN continuous).`,
            `Unknown symbol 'time'.`
        ]);
    });

    test('checks the time domain value', async () => {
        const { errors } = await diagnosticsOf(`
            @TIME_DOMAIN discrete
            MODULE main
        `);
        expect(errors).toEqual([`Unknown time domain 'discrete', expected 'continuous' or 'none'.`]);
    });
});

describe('NuSMV compatibility', () => {

    test('warns about the process keyword, which nuXmv does not support', async () => {
        const { errors, warnings } = await diagnosticsOf(`
            MODULE proc
            MODULE main
            VAR p : process proc;
        `);
        expect(errors).toEqual([]);
        expect(warnings).toEqual([`The 'process' keyword is not supported by nuXmv (only synchronous systems are); it is NuSMV only.`]);
    });
});
