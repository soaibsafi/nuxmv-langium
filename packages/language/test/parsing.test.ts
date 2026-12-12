import { beforeAll, describe, expect, test, vi } from 'vitest';
import { EmptyFileSystem, type LangiumDocument } from 'langium';
import { parseHelper } from 'langium/test';
import type { NuXmvModel } from '@se-buw/nu-xmv-language';
import { createNuXmvServices, isNuXmvModel } from '@se-buw/nu-xmv-language';

let services: ReturnType<typeof createNuXmvServices>;
let parse: ReturnType<typeof parseHelper<NuXmvModel>>;

beforeAll(() => {
    services = createNuXmvServices(EmptyFileSystem);
    parse = parseHelper<NuXmvModel>(services.NuXmv);
});

describe('Parsing', () => {

    test('parses a simple NuSMV model', async () => {
        const document = await parse(`
            -- Test comment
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

        expect(checkDocumentValid(document)).toBeUndefined();
        const model = document.parseResult.value;
        expect(model.modules.map(module => module.name)).toEqual(['main']);
        expect(model.modules[0].elements.map(element => element.$type)).toEqual([
            'VariableDeclaration',
            'AssignConstraint',
            'CtlSpecification'
        ]);
    });

    test('parses the broader NuSMV module syntax', async () => {
        const document = await parse(`
            MODULE counter(enable, limit)
            VAR
                value : 0..15;
                bits : unsigned word[4];
                sbits : signed word[4];
                raw : word[4];
                arr : array 0..3 of boolean;
            IVAR
                input : boolean;
            FROZENVAR
                seed : 0..3;
            DEFINE
                atLimit := value = limit;
                bumped := value + 1;
            CONSTANTS c1, c2;
            ASSIGN
                init(value) := 0;
                next(value) := case
                    enable & !atLimit : value + 1;
                    TRUE : 0;
                esac;
            INIT seed in {0, 1}
            INVAR value >= 0
            TRANS next(value) != value | !enable
            FAIRNESS running
            JUSTICE enable
            COMPASSION (enable, atLimit)

            MODULE main
            VAR
                c : counter(TRUE, 3);
                p : process counter(TRUE, 7);
            CTLSPEC NAME reach := EF c.atLimit
            LTLSPEC G (c.enable -> F c.atLimit)
            INVARSPEC c.value <= 15
            PSLSPEC c.value >= 0
            COMPUTE MIN [ c.value = 0, c.atLimit ]
        `);

        expect(checkDocumentValid(document)).toBeUndefined();
        expect(document.parseResult.value.modules.map(module => module.name)).toEqual(['counter', 'main']);
    });

    test.each([
        ['-x = 1', '((-x) = 1)'],
        ['!a = b', '((!a) = b)'],
        ['a -> b -> c', '(a -> (b -> c))'],
        ['a <-> b <-> c', '((a <-> b) <-> c)'],
        ['a | b & c', '(a | (b & c))'],
        ['a & b U c', '(a & (b U c))'],
        ['G p U q', '((G p) U q)'],
        ['AG x = 1', '(AG (x = 1))'],
        ['!AG p & q', '((!(AG p)) & q)'],
        ['x + 1 < y * 2', '((x + 1) < (y * 2))'],
        ['x in 1 .. 2 union s', '(x in ((1..2) union s))'],
        ['x in -1..5', '(x in ((-1)..5))'],
        ['c ? a : b -> d', '((c ? a : b) -> d)'],
        ['c ? a : d ? e : f', '(c ? a : (d ? e : f))'],
        ['w :: v * 2', '((w :: v) * 2)']
    ])('parses %s as %s', async (input, expected) => {
        const document = await parse(`MODULE main\nINIT ${input}`);
        expect(checkDocumentValid(document)).toBeUndefined();
        const init = document.parseResult.value.modules[0].elements[0] as { expression: unknown };
        expect(render(init.expression)).toBe(expected);
    });

    test('parses PRED and MIRROR declarations', async () => {
        const document = await parse(`
            MODULE main
            VAR x : 0..10;
            PRED x < 5;
            PRED <p1> := x > 2
            MIRROR x;
        `);
        expect(checkDocumentValid(document)).toBeUndefined();
        expect(document.parseResult.value.modules[0].elements.map(element => element.$type)).toEqual([
            'VariableDeclaration', 'PredDeclaration', 'PredDeclaration', 'MirrorDeclaration'
        ]);
    });

    test('parses word constants with digit separators', async () => {
        const document = await parse(`MODULE main\nINIT 0b_0101_1111 = 0ub8_0101_1111 & 0sh12_a9 = 0sh12_a9`);
        expect(checkDocumentValid(document)).toBeUndefined();
    });

    test('does not report grammar ambiguities for negative numbers', async () => {
        const output: unknown[] = [];
        const spies = (['log', 'warn', 'error'] as const).map(method =>
            vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { output.push(args); })
        );
        try {
            const document = await parse(`MODULE main\nVAR x : -3..3;\nINIT x = -1 & -x = 1 & x in -2..-1`);
            expect(checkDocumentValid(document)).toBeUndefined();
        } finally {
            spies.forEach(spy => spy.mockRestore());
        }
        expect(output).toEqual([]);
    });

    test('reports parser errors for invalid input', async () => {
        const document = await parse(`
            MODULE main
            VAR
                x : ;
        `);
        expect(document.parseResult.parserErrors.length).toBeGreaterThan(0);
    });
});

/** Renders an expression AST with explicit parentheses to make precedence visible. */
function render(node: unknown): string {
    const n = node as Record<string, unknown> & { $type: string };
    switch (n.$type) {
        case 'BinaryExpression':
            return `(${render(n.left)} ${n.operator} ${render(n.right)})`;
        case 'UnaryExpression':
            return /^[A-Z]+$/.test(n.operator as string)
                ? `(${n.operator} ${render(n.operand)})`
                : `(${n.operator}${render(n.operand)})`;
        case 'TernaryExpression':
            return `(${render(n.condition)} ? ${render(n.whenTrue)} : ${render(n.whenFalse)})`;
        case 'IntervalLiteral':
            return `(${render(n.lower)}..${render(n.upper)})`;
        case 'GroupedExpression':
            return render(n.expression);
        case 'ReferenceExpression':
            return (n.path as { head: string }).head;
        case 'LiteralExpression':
            return String(n.number ?? n.value);
        default:
            return `<${n.$type}>`;
    }
}

function checkDocumentValid(document: LangiumDocument): string | undefined {
    return document.parseResult.parserErrors.length && `Parser errors:\n  ${document.parseResult.parserErrors.map(e => e.message).join('\n  ')}`
        || document.parseResult.value === undefined && `ParseResult is 'undefined'.`
        || !isNuXmvModel(document.parseResult.value) && `Root AST object is a ${document.parseResult.value.$type}, expected a 'NuXmvModel'.`
        || undefined;
}
