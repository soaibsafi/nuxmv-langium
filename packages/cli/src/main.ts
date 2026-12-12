import { createNuXmvServices, NuXmvLanguageMetaData } from '@se-buw/nu-xmv-language';
import chalk from 'chalk';
import { Command } from 'commander';
import { NodeFileSystem } from 'langium/node';
import * as url from 'node:url';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { loadDocument } from './util.js';
const __dirname = url.fileURLToPath(new URL('.', import.meta.url));

const packagePath = path.resolve(__dirname, '..', 'package.json');
const packageContent = await fs.readFile(packagePath, 'utf-8');

export const checkAction = async (fileNames: string[]): Promise<void> => {
    const services = createNuXmvServices(NodeFileSystem).NuXmv;
    let errorCount = 0;
    for (const fileName of fileNames) {
        const document = await loadDocument(fileName, services);
        const diagnostics = document.diagnostics ?? [];
        for (const diagnostic of diagnostics) {
            const location = `${fileName}:${diagnostic.range.start.line + 1}:${diagnostic.range.start.character + 1}`;
            if (diagnostic.severity === 1) {
                errorCount++;
                console.error(`${location} ${chalk.red('error')} ${diagnostic.message}`);
            } else {
                console.warn(`${location} ${chalk.yellow('warning')} ${diagnostic.message}`);
            }
        }
        if (diagnostics.length === 0) {
            console.log(chalk.green(`${fileName}: no problems found.`));
        }
    }
    if (errorCount > 0) {
        process.exit(1);
    }
};

export default function(): void {
    const program = new Command();

    program.version(JSON.parse(packageContent).version);

    const fileExtensions = NuXmvLanguageMetaData.fileExtensions.join(', ');
    program
        .command('check')
        .alias('validate')
        .argument('<files...>', `model files (possible file extensions: ${fileExtensions})`)
        .description('parses and validates nuXmv/NuSMV models and reports diagnostics')
        .action(checkAction);

    program.parse(process.argv);
}
