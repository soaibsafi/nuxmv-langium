export interface TraceStep {
    /** Step label as printed by nuXmv, e.g. `1.3`. */
    label: string
    loopStart: boolean
    /** Values that changed in this step: nuXmv only prints a variable when its value changes. */
    state: Map<string, string>
    input: Map<string, string>
}

export interface Counterexample {
    /** The property result line, e.g. `-- specification AG x < 2  is false`. */
    property: string
    description: string
    steps: TraceStep[]
}

const RESULT_LINE = /^--\s+(specification|invariant)\b.*\bis\s+false\s*$/i;
const STEP_LINE = /^\s*->\s*(State|Input):\s*(\S+)\s*<-\s*$/;
const ASSIGNMENT_LINE = /^\s*(\S.*?)\s+=\s+(.*?)\s*$/;

export function parseCounterexamples(output: string): Counterexample[] {
    const result: Counterexample[] = [];
    let current: Counterexample | undefined;
    let target: Map<string, string> | undefined;
    let pendingLoop = false;

    for (const line of output.split(/\r?\n/)) {
        if (RESULT_LINE.test(line)) {
            current = { property: line.trim(), description: '', steps: [] };
            result.push(current);
            target = undefined;
            continue;
        }
        if (!current) {
            continue;
        }
        const step = STEP_LINE.exec(line);
        if (step) {
            const [, kind, label] = step;
            let entry = current.steps.find(s => s.label === label);
            if (!entry) {
                entry = { label, loopStart: false, state: new Map(), input: new Map() };
                current.steps.push(entry);
            }
            entry.loopStart ||= pendingLoop;
            pendingLoop = false;
            target = kind === 'Input' ? entry.input : entry.state;
        } else if (/^\s*--\s*Loop starts here/i.test(line)) {
            pendingLoop = true;
        } else if (/^Trace Description:/.test(line)) {
            current.description = line.slice('Trace Description:'.length).trim();
        } else if (/^Trace |^--\s*as demonstrated/.test(line)) {
            continue;
        } else if (/^--|^\S/.test(line)) {
            // Any other unindented line (next result, "-- the result of ...") ends this trace.
            current = undefined;
            target = undefined;
        } else if (target) {
            const assignment = ASSIGNMENT_LINE.exec(line);
            if (assignment) {
                target.set(assignment[1], assignment[2]);
            }
        }
    }
    return result;
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderTable(trace: Counterexample): string {
    const rows = (kind: 'input' | 'state'): string => {
        const names = [...new Set(trace.steps.flatMap(step => [...step[kind].keys()]))];
        return names.map(name => {
            let last: string | undefined;
            const cells = trace.steps.map(step => {
                const value = step[kind].get(name);
                const changed = value !== undefined && last !== undefined;
                last = value ?? last;
                return `<td class="${changed ? 'changed' : ''}">${escapeHtml(last ?? '')}</td>`;
            }).join('');
            return `<tr class="${kind}"><th>${escapeHtml(name)}</th>${cells}</tr>`;
        }).join('\n');
    };
    const header = trace.steps
        .map(step => `<th class="${step.loopStart ? 'loop' : ''}">${step.loopStart ? '↻ ' : ''}${escapeHtml(step.label)}</th>`)
        .join('');
    return `<table><thead><tr><th>Variable</th>${header}</tr></thead><tbody>
${rows('input')}
${rows('state')}
</tbody></table>`;
}

export function renderCounterexamplesHtml(traces: Counterexample[], modelName: string): string {
    const sections = traces.map(trace => `<section>
<h2>${escapeHtml(trace.property.replace(/^--\s*/, ''))}</h2>
<p class="meta">${escapeHtml(trace.description)}${trace.steps.some(s => s.loopStart) ? ' · ↻ marks the start of the loop' : ''}</p>
${renderTable(trace)}
</section>`).join('\n');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>
body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 1em 1em; }
h1 { font-size: 1.2em; }
h2 { font-size: 1em; font-family: var(--vscode-editor-font-family); margin-bottom: .2em; }
.meta { color: var(--vscode-descriptionForeground); margin-top: 0; }
section { overflow-x: auto; margin-bottom: 1.5em; }
table { border-collapse: collapse; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
th, td { border: 1px solid var(--vscode-panel-border, #8884); padding: 2px 8px; text-align: left; white-space: nowrap; }
thead th { background: var(--vscode-editorWidget-background); position: sticky; top: 0; }
tbody th { font-weight: normal; }
tr.input th::after { content: ' (input)'; color: var(--vscode-descriptionForeground); }
td.changed { font-weight: bold; background: var(--vscode-diffEditor-insertedTextBackground, #4c45); }
th.loop { color: var(--vscode-charts-orange, orange); }
</style>
</head>
<body>
<h1>Counterexamples · ${escapeHtml(modelName)}</h1>
${sections}
</body>
</html>`;
}
