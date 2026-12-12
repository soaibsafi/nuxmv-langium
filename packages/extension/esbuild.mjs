//@ts-check
import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as path from 'node:path';

const watch = process.argv.includes('--watch');
const minify = process.argv.includes('--minify');

const success = watch ? 'Watch build succeeded' : 'Build succeeded';

function getTime() {
    const date = new Date();
    return `[${`${padZeroes(date.getHours())}:${padZeroes(date.getMinutes())}:${padZeroes(date.getSeconds())}`}] `;
}

function padZeroes(i) {
    return i.toString().padStart(2, '0');
}

// MIT and similar licenses require shipping the notices of every bundled package.
function writeThirdPartyNotices(metafile) {
    const dirs = new Set();
    for (const input of Object.keys(metafile.inputs)) {
        const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
        if (match) dirs.add(match[1]);
    }
    const sections = [...dirs].sort((a, b) => path.basename(a).localeCompare(path.basename(b))).map(dir => {
        const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        const licenseFile = fs.readdirSync(dir).find(file => /^(licen[sc]e|copying)/i.test(file));
        const text = licenseFile ? fs.readFileSync(path.join(dir, licenseFile), 'utf8').trim() : `License: ${pkg.license}`;
        return `${pkg.name}@${pkg.version} (${pkg.license})\n${'-'.repeat(60)}\n${text}`;
    });
    fs.writeFileSync('ThirdPartyNotices.txt',
        `This extension bundles the following third-party packages.\n\n${sections.join('\n\n\n')}\n`);
}

const plugins = [{
    name: 'watch-plugin',
    setup(build) {
        build.onEnd(result => {
            if (result.errors.length === 0) {
                writeThirdPartyNotices(result.metafile);
                console.log(getTime() + success);
            }
        });
    },
}];

const ctx = await esbuild.context({
    // Entry points for the vscode extension and the language server
    entryPoints: ['src/extension/main.ts', 'src/language/main.ts'],
    outdir: 'out',
    bundle: true,
    target: "ES2017",
    // VSCode's extension host is still using cjs, so we need to transform the code
    format: 'cjs',
    // To prevent confusing node, we explicitly use the `.cjs` extension
    outExtension: {
        '.js': '.cjs'
    },
    loader: { '.ts': 'ts' },
    external: ['vscode'],
    platform: 'node',
    sourcemap: !minify,
    metafile: true,
    minify,
    plugins
});

if (watch) {
    await ctx.watch();
} else {
    await ctx.rebuild();
    ctx.dispose();
}
