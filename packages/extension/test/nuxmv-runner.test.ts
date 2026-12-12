import { describe, expect, test } from 'vitest';
import {
    buildNuXmvCommand,
    buildRunOptionArgs,
    buildTerminalCommand,
    formatNuXmvRunSummary,
    parseNuXmvSpecResults,
    resolveNuXmvExecutable,
    shouldRevealRunOutput
} from '../src/extension/nuxmv-runner.js';

describe('nuXmv runner', () => {

    test('resolves configured and platform-default executables', () => {
        expect(resolveNuXmvExecutable('/opt/nuxmv/bin/nuXmv', 'darwin')).toBe('/opt/nuxmv/bin/nuXmv');
        expect(resolveNuXmvExecutable('', 'darwin')).toBe('nuXmv');
        expect(resolveNuXmvExecutable(undefined, 'linux')).toBe('nuXmv');
        expect(resolveNuXmvExecutable('', 'win32')).toBe('nuXmv.exe');
    });

    test('builds command arguments with default args before the model path', () => {
        expect(buildNuXmvCommand('nuXmv', ['-dcx', '-int'], '/models/model-input.smv')).toEqual({
            executable: 'nuXmv',
            args: ['-dcx', '-int', '/models/model-input.smv']
        });
    });

    test('maps structured run options to flags', () => {
        expect(buildRunOptionArgs({})).toEqual([]);
        expect(buildRunOptionArgs({
            disableCounterexamples: true,
            coneOfInfluence: true,
            dynamicReordering: true,
            bmc: true,
            bmcLength: 15,
            verbosity: 2,
            sourceScript: ' /s/cmds.txt '
        })).toEqual(['-dcx', '-coi', '-dynamic', '-bmc', '-bmc_length', '15', '-v', '2', '-source', '/s/cmds.txt']);
        // bmc_length is meaningless without -bmc; 0 means "nuXmv default"
        expect(buildRunOptionArgs({ bmc: false, bmcLength: 15 })).toEqual([]);
        expect(buildRunOptionArgs({ bmc: true, bmcLength: 0 })).toEqual(['-bmc']);
    });

    test('quotes terminal arguments that need it', () => {
        expect(buildTerminalCommand({ executable: 'nuXmv', args: ['-int', '/my models/a.xmv'] }))
            .toBe('nuXmv -int "/my models/a.xmv"');
    });

    test('parses true and false specification result lines', () => {
        const output = `
            -- specification AG foo is true
            -- specification EF bar is false
            -- SPECIFICATION baz IS TRUE
            -- invariant x < 2  is false
            -- the result of MIN [ x = 0 , x = 3 ]  is 3
            unrelated line
        `;
        expect(parseNuXmvSpecResults(output)).toEqual({
            trueCount: 2,
            falseCount: 2,
            totalCount: 4
        });
    });

    test('formats successful run summaries', () => {
        expect(formatNuXmvRunSummary({
            cancelled: false,
            elapsedMs: 912,
            exitCode: 0,
            specResults: { trueCount: 2, falseCount: 0, totalCount: 2 }
        })).toEqual({
            kind: 'info',
            message: 'nuXmv passed 2 specifications in 912ms. Specs: 2 true, 0 false.',
            statusText: 'nuXmv: Passed'
        });
    });

    test('formats failing spec, nonzero exit, and cancellation summaries', () => {
        expect(formatNuXmvRunSummary({
            cancelled: false,
            elapsedMs: 1200,
            exitCode: 0,
            specResults: { trueCount: 1, falseCount: 1, totalCount: 2 }
        }).kind).toBe('warning');

        expect(formatNuXmvRunSummary({
            cancelled: false,
            elapsedMs: 1200,
            exitCode: 2,
            specResults: { trueCount: 0, falseCount: 0, totalCount: 0 }
        }).kind).toBe('error');

        expect(formatNuXmvRunSummary({
            cancelled: true,
            elapsedMs: 1200,
            exitCode: null,
            signal: 'SIGTERM',
            specResults: { trueCount: 0, falseCount: 0, totalCount: 0 }
        }).statusText).toBe('nuXmv: Cancelled');

        expect(formatNuXmvRunSummary({
            cancelled: false,
            timedOut: true,
            elapsedMs: 5000,
            exitCode: null,
            signal: 'SIGTERM',
            specResults: { trueCount: 1, falseCount: 0, totalCount: 1 }
        })).toEqual({
            kind: 'warning',
            message: 'nuXmv run timed out after 5.0s. Specs: 1 true, 0 false.',
            statusText: 'nuXmv: Timed out'
        });
    });

    test('reveals run output according to configured policy', () => {
        expect(shouldRevealRunOutput('always', 'info')).toBe(true);
        expect(shouldRevealRunOutput('onFailure', 'warning')).toBe(true);
        expect(shouldRevealRunOutput('onFailure', 'error')).toBe(true);
        expect(shouldRevealRunOutput('onFailure', 'info')).toBe(false);
        expect(shouldRevealRunOutput('never', 'error')).toBe(false);
    });
});
