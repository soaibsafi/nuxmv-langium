import { afterAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { clearDocuments, validationHelper } from 'langium/test';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

const { NuXmv, shared } = createNuXmvServices(EmptyFileSystem);
const validate = validationHelper(NuXmv);

afterAll(async () => {
    await clearDocuments(shared);
});

describe('Validation', () => {

    test('accepts a well-typed model', async () => {
        const result = await validate(`
            MODULE main
            VAR
              request : boolean;
              state   : {ready, busy};
            ASSIGN
              init(state) := ready;
              next(state) := case
                               state = ready & request = TRUE : busy;
                               TRUE                           : {ready, busy};
                             esac;
            SPEC
              AG(request -> AF state = busy)
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts enum literals from process-typed paths in comparisons', async () => {
        const result = await validate(`
            MODULE proc
            VAR
                pc : {w1, w2, bc1, bc2, bc3, bc4, bc5};

            MODULE main
            VAR
                p1 : process proc;
                p2 : process proc;
            DEFINE
                p1InB := (p1.pc = bc1 | p1.pc = bc2 | p1.pc = bc3 | p1.pc = bc4 | p1.pc = bc5);
                p2InB := (p2.pc = bc1 | p2.pc = bc2 | p2.pc = bc3 | p2.pc = bc4 | p2.pc = bc5);
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts reusable enum literals from process-typed paths in comparisons', async () => {
        const result = await validate(`
            MODULE proc
            VAR
                pc : {n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, n12,
                      n13, n14, n15, n16, n17, n18, n19, n20, n21, n22};

            MODULE main
            VAR
                p1 : process proc;
                p2 : process proc;
            DEFINE
                n23 := (p1.pc = n3 | p1.pc = n12);
                n24 := (p2.pc = n13 | p2.pc = n22);
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('rejects enum literals that are not valid for the compared enum type', async () => {
        const result = await validate(`
            MODULE proc
            VAR
                pc : {w1, w2, bc1};

            MODULE main
            VAR
                p1 : process proc;
            DEFINE
                bad := p1.pc = definitelyNotAState;
        `);
        expect(messages(result.diagnostics)).toContainEqual(expect.stringContaining(`Unknown symbol 'definitelyNotAState'`));
        await result.dispose();
    });

    test('accepts enum literals assigned to enum-typed variables', async () => {
        const result = await validate(`
            MODULE main
            VAR
                pc : {bc1, bc2};
            ASSIGN
                init(pc) := bc1;
                next(pc) := bc2;
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('reports type errors for operands and assignments', async () => {
        const result = await validate(`
            MODULE main
            VAR
                flag : boolean;
                n : 0..3;
            ASSIGN
                init(flag) := 1;
            INVAR flag & n
            INIT n + flag = 2
        `);
        const diagnostics = messages(result.diagnostics);
        expect(diagnostics).toContainEqual('Invalid initial assignment: cannot assign integer to boolean.');
        expect(diagnostics).toContainEqual(`Operator '&' requires boolean or word operands, found boolean and integer.`);
        expect(diagnostics).toContainEqual(`Operator '+' requires integer, real or word operands, found integer and boolean.`);
        await result.dispose();
    });

    test('accepts the PRED / MIRROR example model', async () => {
        const result = await validate(`
            MODULE main
            VAR
              x : 0..10;

            IVAR
              step : 0..1;

            PRED
              x < 5;

            MIRROR
              x;

            ASSIGN
              init(x) := 0;
              next(x) := (x + step) mod 11;

            INVARSPEC
              next(x) >= 0 & step <= 1;

            LTLSPEC
              G (x = 10 -> next(x) <= 10)
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('checks PRED and MIRROR declarations', async () => {
        const result = await validate(`
            MODULE main
            VAR x : 0..10;
            DEFINE d := x + 1;
            PRED <small> := x < 5;
            PRED x + 1;
            MIRROR d;
            MIRROR nope;
        `);
        const diagnostics = messages(result.diagnostics);
        expect(diagnostics).toContainEqual('Constraint expression must be boolean, found integer.');
        expect(diagnostics).toContainEqual('MIRROR expects a variable.');
        expect(diagnostics).toContainEqual(`Unknown symbol 'nope'.`);
        expect(diagnostics).toHaveLength(3);
        await result.dispose();
    });

    test('accepts word arithmetic, bitwise, comparison, shift, concatenation and bit selection', async () => {
        const result = await validate(`
            MODULE main
            VAR
                w : unsigned word[8];
                v : unsigned word[8];
                s : signed word[4];
                b : boolean;
            INIT w + v = 0ud8_3 & (w & v) = !w & w < v & w :: v = 0ud16_0
            INVAR w[3:0] = 0ub4_0001 & (w << 2) = v & (s >> 1) = -s & word1(b) = w[0:0]
            INIT bool(w[7:7]) & toint(0b_1010_1010) = 170
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('reports words of different width or signedness', async () => {
        const result = await validate(`
            MODULE main
            VAR
                w : unsigned word[8];
                n : unsigned word[4];
                s : signed word[8];
            INVAR w + n = w
            INVAR w = s
            INIT w + 1 = w
        `);
        const diagnostics = messages(result.diagnostics);
        expect(diagnostics).toContainEqual(`Operator '+' requires words of the same type, found unsigned word[8] and unsigned word[4].`);
        expect(diagnostics).toContainEqual(`Operator '=' cannot compare unsigned word[8] with signed word[8].`);
        expect(diagnostics).toContainEqual(`Operator '+' requires integer, real or word operands, found unsigned word[8] and integer.`);
        await result.dispose();
    });

    test('binds unary minus and negation tighter than comparisons', async () => {
        const result = await validate(`
            MODULE main
            VAR
                x : -3..3;
                a : boolean;
                b : boolean;
            INIT x = -1 & -x = 1 & !a = b & x in -2..2
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts integer, mixed and boolean enumerations', async () => {
        const result = await validate(`
            MODULE main
            VAR
                e : {2, 4, -2, 0};
                m : {1, a, OK};
                b : {TRUE, FALSE};
            ASSIGN
                init(e) := -2;
                init(m) := OK;
                next(m) := 1;
                init(b) := TRUE;
            INVAR e + 2 > 0 | m = a | m = 1
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts set-valued (non-deterministic) assignments and array element assignments', async () => {
        const result = await validate(`
            MODULE main
            VAR
                s : {idle, busy, done};
                a : array 0..2 of boolean;
                c : array 1..3 of {P, Q};
                n : 0..5;
            ASSIGN
                init(s) := {idle, busy};
                next(s) := case s = idle : {busy, done}; TRUE : s; esac;
                init(a[0]) := TRUE;
                next(a[1]) := {TRUE, FALSE};
                init(c[1]) := P;
                init(n) := 0..3;
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('rejects assigned enumeration values outside the variable range', async () => {
        const result = await validate(`
            MODULE main
            VAR
                s : {idle, busy};
                t : {other};
            ASSIGN
                init(s) := other;
        `);
        expect(messages(result.diagnostics)).toContainEqual('Invalid initial assignment: cannot assign enumeration to enumeration.');
        await result.dispose();
    });

    test('treats symbolic constants as global across modules', async () => {
        const result = await validate(`
            MODULE worker(state)
            DEFINE
                isDone := state = done;

            MODULE main
            VAR
                s : {idle, done};
                w : worker(s);
            CONSTANTS extra;
            DEFINE
                anywhere := extra = extra;
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('parses and checks the conditional operator', async () => {
        const result = await validate(`
            MODULE main
            VAR
                x : 0..3;
                a : boolean;
            INIT x = (a ? 1 : 2)
            INVAR (x > 1 ? a : !a) & (a ? x = 1 : x = 2 ? TRUE : FALSE)
            INVAR (x ? 1 : 2) = 1
        `);
        expect(messages(result.diagnostics)).toEqual([`Condition of '?:' must be boolean, found integer.`]);
        await result.dispose();
    });

    test('accepts right-associative implication chains', async () => {
        const result = await validate(`
            MODULE main
            VAR a : boolean; b : boolean; c : boolean;
            INIT a -> b -> c
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts NAME on every specification kind and bounded CTL operators in CTLSPEC', async () => {
        const result = await validate(`
            MODULE main
            VAR p : boolean; q : boolean;
            CTLSPEC NAME c1 := EBF 0..3 p
            SPEC ABG 1..2 p & A [ p BU 0..3 q ] & E [ p U q ]
            INVARSPEC NAME inv1 := p | q;
            LTLSPEC NAME l1 := G (p -> F q)
            COMPUTE NAME m1 := MIN [ p, EBF 0..2 q ]
            COMPUTE MAX [ p, q ]
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('accepts empty module argument lists and expression array indices', async () => {
        const result = await validate(`
            MODULE sub
            VAR inner : boolean;

            MODULE main
            VAR
                s : sub();
                a : array 0..3 of boolean;
                i : 0..2;
            INIT a[i + 1] & s.inner
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('reports unknown symbols and unknown members', async () => {
        const result = await validate(`
            MODULE child
            VAR
                inner : boolean;

            MODULE main
            VAR
                c : child;
            INIT missing
            INVAR c.nope
        `);
        const diagnostics = messages(result.diagnostics);
        expect(diagnostics).toContainEqual(`Unknown symbol 'missing'.`);
        expect(diagnostics).toContainEqual(`Unknown symbol 'nope'.`);
        await result.dispose();
    });

    test('does not check members of module parameters, but checks members of non-module variables', async () => {
        const result = await validate(`
            MODULE Adolescent(peer1, peer2)
            VAR kind : {P, M};
            ASSIGN next(kind) := case peer1.kind = peer2.kind : peer1.kind; TRUE : kind; esac;

            MODULE main
            VAR
                a : Adolescent(b, a);
                b : Adolescent(a, b);
                flag : boolean;
            INIT flag.member
        `);
        expect(messages(result.diagnostics)).toEqual([`Unknown symbol 'member'.`]);
        await result.dispose();
    });

    test('explains that identifiers may contain dashes', async () => {
        const result = await validate(`
            MODULE main
            VAR x : 0..3;
            INIT x-1 = 0
        `);
        expect(messages(result.diagnostics)).toEqual([
            `Unknown symbol 'x-1'. Identifiers may contain '-'; write 'x - 1' for a subtraction.`
        ]);
        await result.dispose();
    });

    test('accepts running in fairness constraints of programs with processes', async () => {
        const result = await validate(`
            MODULE proc
            FAIRNESS running
            MODULE main
            VAR p : process proc;
            FAIRNESS running
            JUSTICE running
            COMPASSION (running, p.running)
        `);
        expect(messages(result.diagnostics)).toEqual([]);
        await result.dispose();
    });

    test('reports running in programs without processes, like nuXmv', async () => {
        const result = await validate(`
            MODULE main
            VAR x : boolean;
            FAIRNESS running
        `);
        expect(messages(result.diagnostics)).toEqual([`Unknown symbol 'running'.`]);
        await result.dispose();
    });

    test('reports diagnostics instead of crashing on incomplete variable declarations', async () => {
        const result = await validate(`
            MODULE main
            VAR
                unfinished :
            DEFINE
                stillAlive := TRUE;
        `);
        expect(result.diagnostics.length).toBeGreaterThan(0);
        await result.dispose();
    });

    test('reports diagnostics instead of crashing on incomplete module declarations', async () => {
        const result = await validate(`
            MODULE

            MODULE main
            VAR
                flag : boolean;
        `);
        expect(result.diagnostics.length).toBeGreaterThan(0);
        await result.dispose();
    });

    test('reports diagnostics instead of crashing on incomplete process declarations', async () => {
        const result = await validate(`
            MODULE main
            VAR
                proc : process
        `);
        expect(result.diagnostics.length).toBeGreaterThan(0);
        await result.dispose();
    });

    test('keeps same-named modules isolated between open documents', async () => {
        const first = await validate(`
            MODULE proc
            VAR
                pc : {wrong};

            MODULE main
            VAR
                p1 : process proc;
            DEFINE
                isWrong := p1.pc = wrong;
        `, { documentUri: 'file:///first.smv' });
        const second = await validate(`
            MODULE proc
            VAR
                pc : {right};

            MODULE main
            VAR
                p1 : process proc;
            DEFINE
                isRight := p1.pc = right;
        `, { documentUri: 'file:///second.xmv' });
        try {
            expect(messages(first.diagnostics)).toEqual([]);
            expect(messages(second.diagnostics)).toEqual([]);
        } finally {
            await second.dispose();
            await first.dispose();
        }
    });
});

/** Error messages only; NuSMV-only constructs such as `process` produce nuXmv warnings. */
function messages(diagnostics: { message: string, severity?: number }[]): string[] {
    return diagnostics.filter(diagnostic => diagnostic.severity === 1).map(diagnostic => diagnostic.message);
}
