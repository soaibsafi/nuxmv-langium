# @se-buw/nu-xmv-language

Langium-based language server, parser, and validator for nuXmv / NuSMV models. It has no Node.js dependencies and runs in both Node.js and browsers.

## Installation

```bash
npm install @se-buw/nu-xmv-language langium vscode-languageserver
```

## Usage

```ts
import { createNuXmvServices } from '@se-buw/nu-xmv-language';
const { shared, NuXmv } = createNuXmvServices({ connection, ...fileSystem });
```

The TextMate grammar is also exported at `@se-buw/nu-xmv-language/syntaxes/nu-xmv.tmLanguage.json`.

See the [repository README](https://github.com/soaibsafi/nuxmv-langium#readme) for features and architecture.
