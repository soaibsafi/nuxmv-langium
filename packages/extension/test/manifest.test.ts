import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('Extension manifest', () => {

    test('registers the nu-xmv language for .smv and .xmv files', () => {
        const language = manifest.contributes.languages.find((entry: { id: string }) => entry.id === 'nu-xmv');
        expect(language.extensions).toEqual(['.smv', '.xmv']);
    });

    test('configures -- line comments and /-- --/ block comments', () => {
        const configuration = JSON.parse(readFileSync(new URL('../language-configuration.json', import.meta.url), 'utf8'));
        expect(configuration.comments).toEqual({ lineComment: '--', blockComment: ['/--', '--/'] });
    });

    test('contributes run configuration settings with expected defaults', () => {
        const properties = manifest.contributes.configuration.properties;

        expect(properties['nuxmv.executablePath'].default).toBe('');
        expect(properties['nuxmv.defaultRunArgs'].default).toEqual([]);
        expect(properties['nuxmv.defaultRunArgs'].items).toEqual({ type: 'string' });
        expect(properties['nuxmv.revealRunOutput'].default).toBe('always');
        expect(properties['nuxmv.revealRunOutput'].enum).toEqual(['always', 'onFailure', 'never']);
        expect(properties['nuxmv.disableSemanticChecksOnLargeFiles'].default).toBe(true);
        expect(properties['nuxmv.semanticChecksMaxLines'].default).toBe(10000);
        expect(properties['nuxmv.enableLsp'].default).toBe(true);
        expect(properties['nuxmv.timeout'].default).toBe(0);
        for (const key of ['disableCounterexamples', 'coneOfInfluence', 'dynamicReordering', 'bmc']) {
            expect(properties[`nuxmv.run.${key}`].default).toBe(false);
        }
    });

    test('every command referenced by menus is contributed', () => {
        const commands = new Set(manifest.contributes.commands.map((command: { command: string }) => command.command));
        const menuItems = Object.values(manifest.contributes.menus).flat() as { command: string }[];
        for (const item of menuItems) {
            expect(commands.has(item.command)).toBe(true);
        }
        expect([...commands]).toEqual(expect.arrayContaining(['nuxmv.stop', 'nuxmv.restartServer', 'nuxmv.openSettings']));
    });

    test('contributes captured and terminal run commands', () => {
        const commands = manifest.contributes.commands.map((command: { command: string }) => command.command);
        const commandPaletteItems = manifest.contributes.menus.commandPalette.map((item: { command: string }) => item.command);

        expect(commands).toEqual(expect.arrayContaining(['nuxmv.createTerminal', 'nuxmv.runCurrent', 'nuxmv.runCurrentInTerminal']));
        expect(commandPaletteItems).toEqual(expect.arrayContaining(['nuxmv.runCurrent', 'nuxmv.runCurrentInTerminal']));
    });

    test('maps semantic variable-like tokens to theme-friendly scopes', () => {
        const mapping = manifest.contributes.semanticTokenScopes.find((scope: { language: string }) => scope.language === 'nu-xmv');

        expect(mapping.scopes.property).toEqual(['variable.other.property.nuxmv', 'variable.other.property']);
        expect(mapping.scopes['property:declaration']).toEqual(['entity.name.variable.nuxmv', 'entity.name.variable']);
        expect(mapping.scopes.parameter).toEqual(['variable.parameter.nuxmv', 'variable.parameter']);
        expect(mapping.scopes.function).toEqual(['entity.name.function.nuxmv', 'entity.name.function']);
        expect(mapping.scopes.enumMember).toEqual(['constant.other.enum.nuxmv', 'constant.other.enum']);
    });
});
