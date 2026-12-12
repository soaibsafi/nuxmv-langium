import { afterAll, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { clearDocuments, expectCompletion } from 'langium/test';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

const { NuXmv, shared } = createNuXmvServices(EmptyFileSystem);
const expectNuXmvCompletion = expectCompletion(NuXmv);

afterAll(async () => {
    await clearDocuments(shared);
});

describe('Completion', () => {

    test('triggers completion as soon as identifiers are typed', () => {
        const triggerCharacters = NuXmv.lsp.CompletionProvider.completionOptions?.triggerCharacters ?? [];
        expect(triggerCharacters).toEqual(expect.arrayContaining(['.', '_', 'a', 'Z']));
    });

    test('completes local symbols and builtins in expressions', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE main(arg)
                VAR
                    flag : boolean;
                    color : {red, green};
                DEFINE
                    alias := flag;
                CONSTANTS limit;
                INIT <|>
            `,
            index: 0,
            assert: completions => {
                expect(completionLabels(completions.items)).toEqual(expect.arrayContaining(
                    ['flag', 'color', 'arg', 'alias', 'limit', 'red', 'green', 'TRUE', 'FALSE', 'self']
                ));
            }
        });
    });

    test('completes members after dotted process access', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE child(arg)
                VAR
                    inner : boolean;
                DEFINE
                    alias := inner;

                MODULE sibling
                VAR
                    other : boolean;

                MODULE main
                VAR
                    proc : child(TRUE);
                    siblingProc : sibling;
                    outer : boolean;
                INIT proc.<|>
            `,
            index: 0,
            assert: completions => {
                const labels = completionLabels(completions.items);
                expect(labels).toEqual(expect.arrayContaining(['arg', 'inner', 'alias']));
                for (const unexpected of ['proc', 'siblingProc', 'outer', 'other', 'child', 'sibling', 'TRUE']) {
                    expect(labels).not.toContain(unexpected);
                }
            }
        });
    });

    test('does not invent members for non-module paths', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE child
                VAR
                    inner : boolean;

                MODULE main
                VAR
                    flag : boolean;
                INIT flag.<|>
            `,
            index: 0,
            assert: completions => {
                expect(completionLabels(completions.items)).toEqual([]);
            }
        });
    });

    test('limits process-type completions to module names', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE child
                MODULE helper
                MODULE main
                VAR
                    flag : boolean;
                    proc : process <|>
            `,
            index: 0,
            assert: completions => {
                const labels = completionLabels(completions.items);
                expect(labels).toEqual(expect.arrayContaining(['child', 'helper', 'main']));
                expect(labels).not.toContain('flag');
            }
        });
    });

    test('includes enum values in assignment completions', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE main
                VAR
                    color : {red, green};
                ASSIGN
                    color := <|>
            `,
            index: 0,
            assert: completions => {
                expect(completionLabels(completions.items)).toEqual(expect.arrayContaining(['red', 'green']));
            }
        });
    });

    test('preserves grammar keyword completions', async () => {
        await expectNuXmvCompletion({
            text: `
                MODULE main
                <|>
            `,
            index: 0,
            assert: completions => {
                expect(completionLabels(completions.items)).toEqual(expect.arrayContaining(['VAR', 'ASSIGN', 'DEFINE']));
            }
        });
    });
});

function completionLabels(items: { label: string | { label: string } }[]): string[] {
    return items.map(item => typeof item.label === 'string' ? item.label : item.label.label);
}
