<div align="center">
  <h1>nuXmv-Langium</h1>
  <p>A <a href="https://langium.org/">Langium</a>-based Language Server, library, CLI, and VS Code extension for nuXmv / NuSMV models.</p>

  <p>
    <a href="https://www.npmjs.com/package/@se-buw/nu-xmv-language"><img src="https://img.shields.io/npm/v/@se-buw/nu-xmv-language" alt="npm version"></a>
    <a href="https://play.formal-methods.net/"><img src="https://img.shields.io/website?url=https%3A%2F%2Fplay.formal-methods.net%2F&label=FM%20Playground" alt="FM Playground"></a>
  </p>
</div>

## Features

- **nuXmv / NuSMV grammar** with module, variable, transition, and temporal specification support.
- **Diagnostics**: scope-aware name resolution, module checks, type checking, and structural rules.
- **LSP editor features**: completion, go to definition/navigation, document symbols, and semantic highlighting.
- **Zero Node.js dependencies** in `@se-buw/nu-xmv-language` — runs in both Node.js and browsers.

## Usage

### Library / Language Server (`@se-buw/nu-xmv-language`)

```bash
npm install @se-buw/nu-xmv-language langium vscode-languageserver
```

```ts
import { EmptyFileSystem } from 'langium';
import { startLanguageServer } from 'langium/lsp';
import { createConnection } from 'vscode-languageserver/browser.js';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

const connection = createConnection(/* reader, writer */);
const { shared } = createNuXmvServices({ connection, ...EmptyFileSystem });
startLanguageServer(shared);
```

Language ID is `nu-xmv` (`.smv`, `.xmv`). The TextMate grammar is exported at `@se-buw/nu-xmv-language/syntaxes/nu-xmv.tmLanguage.json`.

### CLI

```bash
node packages/cli/bin/cli.js check model.smv
```

## Packages

| Package | Description |
| :--- | :--- |
| [`packages/language`](packages/language) | Core grammar, scoping, type checker, validation, and LSP (`@se-buw/nu-xmv-language`). |
| [`packages/cli`](packages/cli) | CLI for validating nuXmv / NuSMV models (`nu-xmv-cli`). |
| [`packages/extension`](packages/extension) | VS Code extension (`vscode-nuxmv-langium`). |

## Development

Requires **Node.js ≥ 20.10.0** and **npm ≥ 10.2.3**.

```bash
npm install
npm run langium:generate
npm run build
npm test
```

## License

[MIT](packages/language/LICENSE)

## Acknowledgments

- [vscode-nusmv](https://github.com/LiamWalsh98/vscode-nusmv) - An intial NuSMV implementation 

