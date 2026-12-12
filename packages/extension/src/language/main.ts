import { DocumentState } from 'langium';
import { startLanguageServer } from 'langium/lsp';
import { NodeFileSystem } from 'langium/node';
import { createConnection, ProposedFeatures } from 'vscode-languageserver/node.js';
import { createNuXmvServices } from '@se-buw/nu-xmv-language';

// Create a connection to the client
const connection = createConnection(ProposedFeatures.all);

// Inject the shared services and language-specific services
const { shared } = createNuXmvServices({ connection, ...NodeFileSystem });

// Start the language server with the shared services.
// Completion needs computed scopes so local symbols are available while typing.
startLanguageServer(shared, {
    CompletionProvider: DocumentState.ComputedScopes
});
