import { Cancellation, DefaultWorkspaceManager, type LangiumDocument } from 'langium';
import type { WorkspaceFolder } from 'vscode-languageserver-types';

/**
 * Avoid eagerly indexing every .smv / .xmv file in the workspace at startup.
 * Large benchmark models can keep the language server busy long enough
 * that live diagnostics appear stale in the editor.
 */
export class NuXmvWorkspaceManager extends DefaultWorkspaceManager {
    override async initializeWorkspace(
        folders: WorkspaceFolder[],
        cancelToken: Cancellation.CancellationToken = Cancellation.CancellationToken.None
    ): Promise<void> {
        const documents: LangiumDocument[] = [];
        const collector = (document: LangiumDocument): void => {
            documents.push(document);
            if (!this.langiumDocuments.hasDocument(document.uri)) {
                this.langiumDocuments.addDocument(document);
            }
        };

        await this.loadAdditionalDocuments(folders, collector);
        this._ready.resolve();
        await this.documentBuilder.build(documents, this.initialBuildOptions, cancelToken);
    }
}
