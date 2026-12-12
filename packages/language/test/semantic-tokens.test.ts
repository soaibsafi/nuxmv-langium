import { afterEach, describe, expect, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { clearDocuments, highlightHelper } from 'langium/test';
import { SemanticTokenTypes } from 'vscode-languageserver';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

const { NuXmv, shared } = createNuXmvServices(EmptyFileSystem);
const highlight = highlightHelper(NuXmv);

afterEach(async () => {
    await clearDocuments(shared);
});

type Token = { text: string, tokenType: SemanticTokenTypes };

describe('Semantic tokens', () => {

    test('highlights references for variables, defines, enum members, parameters, and temporal operators', async () => {
        const { tokens } = await highlight(`
            MODULE n0001(n0002, n0003, N0004)
            VAR
                n0005 : {n0006, n0007};
            DEFINE
                n0008 := n0003 = n0002;
                n0009 := n0003 > 0 & !n0008;
            SPEC AG (n0005 = n0006 -> AF (n0005 = n0007));

            MODULE main
            VAR
                n0003 : 0..1;
                N0004 : 0..1;
                n0010 : process n0001(1, n0003, N0004);
            SPEC EF n0010.n0009;
        `);

        expectTokenCount(tokens, 'n0008', SemanticTokenTypes.function, 1);
        expectTokenCount(tokens, 'n0009', SemanticTokenTypes.function, 1);
        expectTokenCount(tokens, 'n0006', SemanticTokenTypes.enumMember, 1);
        expectTokenCount(tokens, 'n0007', SemanticTokenTypes.enumMember, 1);
        expectTokenCount(tokens, 'n0002', SemanticTokenTypes.parameter, 2);
        expectTokenCount(tokens, 'N0004', SemanticTokenTypes.property, 1);
        expectTokenCount(tokens, 'AG', SemanticTokenTypes.keyword, 1);
        expectTokenCount(tokens, 'AF', SemanticTokenTypes.keyword, 1);
        expectTokenCount(tokens, 'EF', SemanticTokenTypes.keyword, 1);
    });
});

function expectTokenCount(tokens: Token[], text: string, tokenType: SemanticTokenTypes, minimumCount: number): void {
    const count = tokens.filter(token => token.text === text && token.tokenType === tokenType).length;
    expect(count, `Expected at least ${minimumCount} '${text}' tokens of type ${tokenType}, got ${count}.`).toBeGreaterThanOrEqual(minimumCount);
}
