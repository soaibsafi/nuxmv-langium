import { describe, expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { NuXmvLanguageMetaData } from '@se-buw/nu-xmv-language';

describe('Syntax highlighting setup', () => {

    test('uses a manual TextMate grammar with nuXmv-specific scopes', async () => {
        const grammar = JSON.parse(await readFile(new URL('../syntaxes/nu-xmv.tmLanguage.json', import.meta.url), 'utf-8'));
        const serialized = JSON.stringify(grammar);

        expect(grammar.scopeName).toBe('source.nuxmv');
        expect(grammar.fileTypes).toEqual(['smv', 'xmv']);
        for (const scope of [
            'entity.name.type.module.nuxmv',
            'entity.name.type.module.reference.nuxmv',
            'entity.name.variable.declaration.nuxmv',
            'entity.name.function.define.nuxmv',
            'constant.other.enum.nuxmv',
            'keyword.operator.temporal.nuxmv',
            'support.function.builtin.nuxmv',
            'constant.numeric.word.nuxmv',
            'constant.numeric.real.nuxmv',
            'comment.block.nuxmv',
            'keyword.operator.temporal.at.nuxmv'
        ]) {
            expect(serialized).toContain(scope);
        }
    });

    test('does not regenerate the manual TextMate grammar from Langium config', async () => {
        const config = JSON.parse(await readFile(new URL('../langium-config.json', import.meta.url), 'utf-8'));
        expect(config.languages[0].textMate).toBeUndefined();
    });

    test('registers both .smv and .xmv file extensions', () => {
        expect(NuXmvLanguageMetaData.fileExtensions).toEqual(['.smv', '.xmv']);
    });
});
