export type NuXmvRevealRunOutput = 'always' | 'onFailure' | 'never';
export type NuXmvRunMessageKind = 'info' | 'warning' | 'error';

export interface NuXmvCommand {
    executable: string
    args: string[]
}

export interface NuXmvSpecResults {
    trueCount: number
    falseCount: number
    totalCount: number
}

export interface NuXmvRunOptions {
    disableCounterexamples?: boolean
    coneOfInfluence?: boolean
    dynamicReordering?: boolean
    bmc?: boolean
    bmcLength?: number
    verbosity?: number
    sourceScript?: string
}

export interface NuXmvRunCompletion {
    cancelled: boolean
    timedOut?: boolean
    elapsedMs: number
    exitCode: number | null
    signal?: NodeJS.Signals | null
    specResults: NuXmvSpecResults
}

export interface NuXmvRunSummary {
    kind: NuXmvRunMessageKind
    message: string
    statusText: string
}

const SPEC_RESULT_PATTERN = /^\s*--\s*(?:specification|invariant)\b.*?\bis\s+(true|false)\b.*$/gim;

export function resolveNuXmvExecutable(configuredPath: string | undefined, platform: NodeJS.Platform = process.platform): string {
    return configuredPath?.trim()
        ? configuredPath
        : platform === 'win32' ? 'nuXmv.exe' : 'nuXmv';
}

export function buildNuXmvCommand(executable: string, defaultRunArgs: readonly string[], modelPath: string): NuXmvCommand {
    return {
        executable,
        args: [...defaultRunArgs, modelPath]
    };
}

/** Maps the structured nuxmv.run.* settings to nuXmv command-line flags. */
export function buildRunOptionArgs(options: NuXmvRunOptions): string[] {
    const args: string[] = [];
    if (options.disableCounterexamples) args.push('-dcx');
    if (options.coneOfInfluence) args.push('-coi');
    if (options.dynamicReordering) args.push('-dynamic');
    if (options.bmc) {
        args.push('-bmc');
        if (options.bmcLength !== undefined && options.bmcLength > 0) args.push('-bmc_length', String(options.bmcLength));
    }
    if (options.verbosity !== undefined && options.verbosity > 0) args.push('-v', String(options.verbosity));
    if (options.sourceScript?.trim()) args.push('-source', options.sourceScript.trim());
    return args;
}

export function parseNuXmvSpecResults(output: string): NuXmvSpecResults {
    let trueCount = 0;
    let falseCount = 0;
    for (const match of output.matchAll(SPEC_RESULT_PATTERN)) {
        if (match[1].toLowerCase() === 'true') {
            trueCount++;
        } else {
            falseCount++;
        }
    }
    return {
        trueCount,
        falseCount,
        totalCount: trueCount + falseCount
    };
}

export function formatNuXmvRunSummary(completion: NuXmvRunCompletion): NuXmvRunSummary {
    const duration = formatDuration(completion.elapsedMs);
    const specSummary = formatSpecSummary(completion.specResults);
    if (completion.cancelled) {
        return {
            kind: 'warning',
            message: `nuXmv run cancelled after ${duration}. ${specSummary}`,
            statusText: 'nuXmv: Cancelled'
        };
    }

    if (completion.timedOut) {
        return {
            kind: 'warning',
            message: `nuXmv run timed out after ${duration}. ${specSummary}`,
            statusText: 'nuXmv: Timed out'
        };
    }

    if (completion.exitCode !== 0) {
        const exit = completion.exitCode === null
            ? `signal ${completion.signal ?? 'unknown'}`
            : `code ${completion.exitCode}`;
        return {
            kind: 'error',
            message: `nuXmv exited with ${exit} after ${duration}. ${specSummary}`,
            statusText: 'nuXmv: Error'
        };
    }

    if (completion.specResults.falseCount > 0) {
        return {
            kind: 'warning',
            message: `nuXmv completed with ${completion.specResults.falseCount} failing specification${plural(completion.specResults.falseCount)} after ${duration}. ${specSummary}`,
            statusText: 'nuXmv: Failed'
        };
    }

    if (completion.specResults.totalCount > 0) {
        return {
            kind: 'info',
            message: `nuXmv passed ${completion.specResults.totalCount} specification${plural(completion.specResults.totalCount)} in ${duration}. ${specSummary}`,
            statusText: 'nuXmv: Passed'
        };
    }

    return {
        kind: 'info',
        message: `nuXmv completed in ${duration}. ${specSummary}`,
        statusText: 'nuXmv: Passed'
    };
}

export function shouldRevealRunOutput(mode: NuXmvRevealRunOutput, kind: NuXmvRunMessageKind): boolean {
    return mode === 'always' || (mode === 'onFailure' && kind !== 'info');
}

export function buildTerminalCommand(command: NuXmvCommand): string {
    return [command.executable, ...command.args].map(quoteShellArg).join(' ');
}

function formatSpecSummary(results: NuXmvSpecResults): string {
    return results.totalCount === 0
        ? 'No specification results found.'
        : `Specs: ${results.trueCount} true, ${results.falseCount} false.`;
}

function formatDuration(elapsedMs: number): string {
    return elapsedMs < 1000
        ? `${elapsedMs}ms`
        : `${(elapsedMs / 1000).toFixed(1)}s`;
}

function plural(count: number): string {
    return count === 1 ? '' : 's';
}

function quoteShellArg(arg: string): string {
    if (/^[A-Za-z0-9_./:=-]+$/.test(arg)) {
        return arg;
    }
    return `"${arg.replace(/(["\\$`])/g, '\\$1')}"`;
}
