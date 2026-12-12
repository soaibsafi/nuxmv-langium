import {
    AstNode,
    AstNodeDescription,
    DefaultScopeComputation,
    DefaultScopeProvider,
    LangiumDocument,
    LocalSymbols,
    MultiMap
} from 'langium';
import type { ReferenceInfo } from 'langium';
import {
    isAsyncProcessType,
    isSyncProcessType,
    NuXmvModel
} from './generated/ast.js';
import { NuXmvServices } from './nu-xmv-module.js';
import { collectDeclaredModules, collectModuleSymbols } from './nu-xmv-symbols.js';

export class NuXmvScopeComputation extends DefaultScopeComputation {

    constructor(services: NuXmvServices) {
        super(services);
    }

    override async collectLocalSymbols(document: LangiumDocument): Promise<LocalSymbols> {
        const scopes = new MultiMap<AstNode, AstNodeDescription>();
        const root = document.parseResult.value as NuXmvModel;
        for (const module of root.modules) {
            for (const symbol of collectModuleSymbols(module)) {
                scopes.add(module, this.descriptions.createDescription(symbol, symbol.name, document));
            }
        }
        return scopes;
    }
}

export class NuXmvScopeProvider extends DefaultScopeProvider {

    override getScope(context: ReferenceInfo) {
        if (
            context.property === 'module' &&
            (isAsyncProcessType(context.container) || isSyncProcessType(context.container))
        ) {
            return this.createScopeForNodes(collectDeclaredModules(context.container));
        }
        return super.getScope(context);
    }
}
