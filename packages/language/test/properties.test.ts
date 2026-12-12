import { afterEach, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { clearDocuments, parseHelper } from 'langium/test';
import { computePropertyIndices, createNuXmvServices, type NuXmvModel } from '@se-buw/nu-xmv-language';

const { NuXmv, shared } = createNuXmvServices(EmptyFileSystem);
const parse = parseHelper<NuXmvModel>(NuXmv);

afterEach(async () => {
    await clearDocuments(shared);
});

async function indices(text: string): Promise<string[] | undefined> {
    const document = await parse(text);
    return computePropertyIndices(document.parseResult.value)
        ?.map(({ index, instance, property }) => `${index} ${instance || '-'} ${property.$cstNode?.text.trim()}`);
}

describe('nuXmv property indices (-n)', () => {

    // Expected output copied from `show_property` on nuXmv for the same model.
    test('groups by kind with instance properties expanded where the instance is declared', async () => {
        expect(await indices(`
MODULE sub(v)
VAR s : boolean;
SPEC AG (s | !s)
LTLSPEC G (s | !s)
MODULE main
VAR x : 0..5; inst : sub(x); inst2 : sub(x);
INVARSPEC x < 5
LTLSPEC G x < 3
SPEC AG x < 4
COMPUTE MIN[x = 0, x = 3]
LTLSPEC NAME foo := F x = 2
SPEC AG x < 2
INVARSPEC x < 3
`)).toEqual([
            '0 inst SPEC AG (s | !s)',
            '1 inst2 SPEC AG (s | !s)',
            '2 - SPEC AG x < 4',
            '3 - SPEC AG x < 2',
            '4 - COMPUTE MIN[x = 0, x = 3]',
            '5 inst LTLSPEC G (s | !s)',
            '6 inst2 LTLSPEC G (s | !s)',
            '7 - LTLSPEC G x < 3',
            '8 - LTLSPEC NAME foo := F x = 2',
            '9 - INVARSPEC x < 5',
            '10 - INVARSPEC x < 3'
        ]);
    });

    test('follows source order of VAR sections and nested instances', async () => {
        expect(await indices(`
MODULE leaf
VAR q : boolean;
INVARSPEC q | !q
MODULE sub
VAR s : boolean; l : leaf;
INVARSPEC s | !s
MODULE main
VAR x : 0..5;
INVARSPEC x < 5
PSLSPEC always (x < 5);
VAR a : sub;
INVARSPEC x < 3
CTLSPEC AG x < 9
VAR b : process sub;
`)).toEqual([
            '0 - CTLSPEC AG x < 9',
            '1 - PSLSPEC always (x < 5);',
            '2 - INVARSPEC x < 5',
            '3 a.l INVARSPEC q | !q',
            '4 a INVARSPEC s | !s',
            '5 - INVARSPEC x < 3',
            '6 b.l INVARSPEC q | !q',
            '7 b INVARSPEC s | !s'
        ]);
    });

    test('gives up instead of guessing', async () => {
        expect(await indices('MODULE m\nVAR x : boolean;\nINVARSPEC x')).toBeUndefined(); // no main
        expect(await indices('MODULE m\nVAR x : boolean;\nINVARSPEC x\nMODULE main\nVAR a : array 0..1 of m;')).toBeUndefined();
        expect(await indices('MODULE main\nVAR a : missing;\nINVARSPEC TRUE')).toBeUndefined();
        expect(await indices('MODULE main\nVAR a : main;\nINVARSPEC TRUE')).toBeUndefined();
    });
});

describe('Check code lenses', () => {

    test('emits one lens per property instance with the -n index as argument', async () => {
        const document = await parse(`
MODULE sub
VAR s : boolean;
INVARSPEC s
MODULE main
VAR a : sub; b : sub;
LTLSPEC F TRUE
`);
        const lenses = await NuXmv.lsp.CodeLensProvider.provideCodeLens(document, { textDocument: { uri: document.uri.toString() } });
        expect(lenses?.map(lens => [lens.range.start.line, lens.command?.title, lens.command?.command, lens.command?.arguments?.[1]])).toEqual([
            [6, '▶ Check', 'nuxmv.checkProperty', 0],
            [3, '▶ Check in a', 'nuxmv.checkProperty', 1],
            [3, '▶ Check in b', 'nuxmv.checkProperty', 2]
        ]);
    });
});
