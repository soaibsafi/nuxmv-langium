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
    const diagnostics = { errors: pick(1), warnings: pick(2) };
    await result.dispose();
    return diagnostics;
}

describe('next() and input variables', () => {

    test('allows next() and input variables where the manual allows them', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            IVAR i : boolean;
            VAR s : boolean; f : boolean;
            FROZENVAR k : boolean;
            DEFINE
                moved := next(s) != s;
            ASSIGN
                init(f) := TRUE;
                next(f) := next(s) | i;
                init(k) := s;
            TRANS i -> next(s)
            INVAR i | s
            INVARSPEC (i -> s) & next(s) | moved
            LTLSPEC F (X i -> s) & G (moved -> next(s))
            JUSTICE i
        `);
        expect(errors).toEqual([]);
    });

    test('rejects next() in simple expressions and nested next()', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR s : boolean; x : boolean;
            DEFINE moved := next(s) != s;
            ASSIGN
                init(x) := next(s);
            INIT next(s)
            INVAR moved
            SPEC AG next(s)
            FAIRNESS next(s)
            TRANS next(next(s))
        `);
        expect(errors).toEqual([
            'next() is not allowed in init() assignments.',
            'next() is not allowed in INIT constraints.',
            `DEFINE 'moved' contains next(), which is not allowed in INVAR constraints.`,
            'next() is not allowed in CTL specifications.',
            'next() is not allowed in fairness constraints.',
            'next() cannot be applied twice: nested next() is not allowed.'
        ]);
    });

    test('rejects input variables where the manual forbids them', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            IVAR i : boolean;
            VAR s : boolean;
            DEFINE uses := i & s;
            ASSIGN
                init(i) := TRUE;
                next(i) := FALSE;
            INIT i = s
            TRANS next(i -> s)
            SPEC AF (i -> s)
            SPEC AG uses
        `);
        expect(errors).toEqual([
            `Input variable 'i' cannot be assigned.`,
            `Input variable 'i' cannot be assigned.`,
            `Input variable 'i' cannot be used in INIT constraints.`,
            `Input variable 'i' cannot be used inside next().`,
            `Input variable 'i' cannot be used in CTL specifications.`,
            `DEFINE 'uses' uses input variable 'i', which is not allowed in CTL specifications.`
        ]);
    });
});

describe('assignments', () => {

    test('frozen variables can only be assigned with init()', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            FROZENVAR a : boolean; b : boolean; c : boolean;
            VAR d : boolean;
            ASSIGN
                init(a) := d;
                next(b) := d;
                c := d;
        `);
        expect(errors).toEqual([
            `Frozen variable 'b' can only be assigned with init().`,
            `Frozen variable 'c' can only be assigned with init().`
        ]);
    });

    test('only variables can be assigned', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR s : boolean;
            DEFINE d := s;
            ASSIGN d := TRUE;
        `);
        expect(errors).toEqual([`Only variables can be assigned, 'd' is not a variable.`]);
    });

    test('enforces the single assignment rule', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR x : 0..3; y : 0..3; z : 0..3; a : array 0..1 of boolean;
            ASSIGN
                x := 1;
                x := 2;
                init(y) := 0;
                init(y) := 1;
                z := 1;
                next(z) := 2;
                init(a[0]) := TRUE;
                init(a[1]) := FALSE;
        `);
        expect(errors).toEqual([
            `'x' is assigned more than once.`,
            'init(y) is assigned more than once.',
            `'z' is assigned with ':=' and cannot also be assigned with init() or next().`
        ]);
    });

    test('detects combinatorial loops but accepts loops broken by next()', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR a : boolean; b : boolean; c : boolean; d : boolean; e : boolean; f : boolean;
            DEFINE viaDefine := f;
            ASSIGN
                a := b;
                b := !a;
                c := d;
                next(d) := c;
                next(e) := next(f);
                next(f) := !next(e);
                init(f) := viaDefine;
        `);
        expect(errors).toEqual([
            'Combinatorial loop in assignments: a -> b -> a.',
            'Combinatorial loop in assignments: next(e) -> next(f) -> next(e).',
            'Combinatorial loop in assignments: init(f) -> init(f).'
        ]);
    });
});

describe('declarations and modules', () => {

    test('reports duplicate declarations, enumeration values and modules', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE sub(p)
            VAR p : boolean;

            MODULE main
            VAR
                x : boolean;
                x : 0..3;
                e : {a, b, a};
                s : sub(TRUE);
            DEFINE s := TRUE;

            MODULE sub
        `);
        expect(errors).toEqual([
            `Duplicate module 'sub'.`,
            `Duplicate declaration of 'p' in module 'sub'.`,
            `Duplicate declaration of 'x' in module 'main'.`,
            `Duplicate enumeration value 'a'.`,
            `Duplicate declaration of 's' in module 'main'.`
        ]);
    });

    test('checks module instantiation arity and main', async () => {
        const { errors, warnings } = await diagnosticsOf(`
            MODULE sub(a, b)
            MODULE main(oops)
            VAR
                one : sub(TRUE);
                two : sub(TRUE, FALSE);
                three : sub;
        `);
        expect(errors).toEqual([
            `Module 'main' must not have parameters.`,
            `Module 'sub' expects 2 parameters, found 1.`,
            `Module 'sub' expects 2 parameters, found 0.`
        ]);
        expect(warnings).toEqual([]);
    });

    test('reports a missing main module', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE library
            VAR x : boolean;
        `);
        expect(errors).toEqual([`No module named 'main': nuXmv starts from the module 'main'.`]);
    });

    test('reports circular DEFINEs and circular module instantiation', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE a
            VAR inner : b;
            MODULE b
            VAR inner : a;
            MODULE main
            VAR x : boolean;
            DEFINE
                p := q & x;
                q := r;
                r := p;
                fine := x;
        `);
        expect(errors).toEqual([
            'Circular module instantiation: a -> b -> a.',
            'Circular definition: p -> q -> r -> p.'
        ]);
    });
});

// Each case below was checked against the nuXmv 2.0.0 binary (read_model + flatten_hierarchy).
describe('agreement with nuXmv', () => {

    test('accepts what nuXmv accepts', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE foo(x)
            ASSIGN next(x) := TRUE;

            MODULE main
            DEFINE
                N := 4;
                d[0] := n;
                d[1] := n + 1;
            VAR
                s : {a, b, c};
                n : 0..3;
                v : boolean;
                f : foo(v);
                r : 0..N * 2;
                arr : array 0..(N - 1) of boolean;
            FROZENVAR
            INIT s = {a} & d[0] = 1
            ASSIGN
                init(arr[N - 3]) := TRUE;
                init(arr[1 + 1]) := FALSE;
        `);
        expect(errors).toEqual([]);
    });

    test('requires semicolons after declarations and assignments, not after constraints', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            CONSTANTS c1, c2
            VAR a : boolean
                b : boolean;
            DEFINE d := a
            ASSIGN init(a) := TRUE
            INIT a
            TRANS a
            INVARSPEC a
        `);
        expect(errors).toEqual([
            `Missing ';' at the end of this CONSTANTS declaration.`,
            `Missing ';' at the end of this variable declaration.`,
            `Missing ';' at the end of this DEFINE.`,
            `Missing ';' at the end of this assignment.`
        ]);
    });

    test('allows LTL operators only in LTLSPEC and CTL operators only in CTLSPEC / SPEC / COMPUTE', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR p : boolean;
            DEFINE psi := TRUE U p;
            INIT G p
            SPEC AG (p -> G p)
            LTLSPEC EF p
            INVARSPEC F p
            COMPUTE MIN [ p, EF p ]
            SPEC E [ p U p ]
            LTLSPEC G F p & (p U p)
        `);
        expect(errors).toEqual([
            `Temporal operator 'U' is not allowed in DEFINE declarations.`,
            `Temporal operator 'G' is not allowed in INIT constraints.`,
            `LTL operator 'G' is not allowed in CTL specifications.`,
            `CTL operator 'EF' is not allowed in LTL specifications.`,
            `Temporal operator 'F' is not allowed in INVARSPEC specifications.`
        ]);
    });

    test('checks array subscripts', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                a : array 1..2 of boolean;
                w : unsigned word[4];
                i : 1..2;
                y : 0..3;
            INIT a[0]
            INIT w[1]
            INIT a[y mod 2 = 0]
            ASSIGN next(a[i]) := TRUE;
        `);
        expect(errors).toEqual([
            'Array index 0 is outside of the allowed range [1, 2].',
            'Only arrays can be indexed with [ ], found unsigned word[4].',
            'Array index must be an integer or word, found boolean.',
            'Array subscripts on the left-hand side of assignments must be constant.'
        ]);
    });

    test('rejects variable range bounds and out-of-range integers', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR c : 0..3; s : 0..c; x : integer;
            INIT x = 10000000000
        `);
        expect(errors).toEqual([
            `Invalid subrange: bounds must be constants, 'c' is a variable.`,
            'Integer constant 10000000000 is out of range (at most 2147483647).'
        ]);
    });

    test('treats U inside A [ ... ] as CTL and rejects temporal formulas as operands', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR p : boolean; q : boolean; x : 0..3;
            SPEC AG (A [ !p U p & q ])
            LTLSPEC G (p = G q)
            LTLSPEC G (x @F p = 1)
        `);
        expect(errors).toEqual([`Temporal operator 'G' cannot be an operand of '='.`]);
    });

    test('checks case results and declarations that clash with element-wise DEFINEs', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                n : 0..3;
                b : boolean;
                legs : array 0..1 of boolean;
                MNUM : {3};
                y : 1..MNUM;
            DEFINE
                legs[0] := TRUE;
            ASSIGN
                next(n) := case b : 1; TRUE : b; esac;
                next(legs) := case b : legs; TRUE : legs; esac;
        `);
        expect(errors).toEqual([
            `Duplicate declaration of 'legs[0]' in module 'main'.`,
            'Incompatible result types in case expression: integer and boolean.',
            'Arrays cannot be the result of a case or conditional expression.'
        ]);
    });

    test('treats process instance names as symbolic constants', async () => {
        const { errors } = await diagnosticsOf(`
            MODULE main
            VAR
                fork : {nobody, i};
                x : 0..3;
                p_i : process person;
            ASSIGN
                next(fork) := case fork = p_i : i; TRUE : fork; esac;
                next(x) := case x = p_i : 1; TRUE : x; esac;
            MODULE person
            VAR hungry : boolean;
        `);
        expect(errors).toEqual([`Operator '=' cannot compare integer with enumeration.`]);
    });

    test('rejects non-ASCII whitespace like nuXmv', async () => {
        const result = await validate('MODULE main\nVAR\n\u00a0 a : boolean;\n');
        expect(result.document.parseResult.lexerErrors.length).toBeGreaterThan(0);
        await result.dispose();
    });
});
