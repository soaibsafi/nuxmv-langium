import { inject, type Module } from 'langium';
import {
    createDefaultModule,
    createDefaultSharedModule,
    type DefaultSharedModuleContext,
    type LangiumServices,
    type LangiumSharedServices,
    type PartialLangiumServices,
    type PartialLangiumSharedServices
} from 'langium/lsp';
import { NuXmvGeneratedModule, NuXmvGeneratedSharedModule } from './generated/module.js';
import { NuXmvCompletionProvider } from './nu-xmv-completion.js';
import { NuXmvLinker } from './nu-xmv-linker.js';
import { NuXmvDeclarationProvider, NuXmvDefinitionProvider } from './nu-xmv-navigation.js';
import { NuXmvCodeLensProvider } from './nu-xmv-properties.js';
import { NuXmvSemanticTokenProvider } from './nu-xmv-semantic-tokens.js';
import { NuXmvScopeComputation, NuXmvScopeProvider } from './nu-xmv-scope.js';
import { NuXmvValidator, registerValidationChecks } from './nu-xmv-validator.js';
import { NuXmvWorkspaceManager } from './nu-xmv-workspace-manager.js';

/**
 * Declaration of custom services.
 */
export type NuXmvAddedServices = {
    lsp: {
        CodeLensProvider: NuXmvCodeLensProvider
        CompletionProvider: NuXmvCompletionProvider
        DeclarationProvider: NuXmvDeclarationProvider
        DefinitionProvider: NuXmvDefinitionProvider
        SemanticTokenProvider: NuXmvSemanticTokenProvider
    }
    references: {
        Linker: NuXmvLinker
        ScopeComputation: NuXmvScopeComputation
        ScopeProvider: NuXmvScopeProvider
    }
    validation: {
        NuXmvValidator: NuXmvValidator
    }
};

/**
 * Union of Langium default services and the custom services.
 */
export type NuXmvServices = LangiumServices & NuXmvAddedServices;

/**
 * Dependency injection module that overrides Langium default services and contributes the
 * declared custom services.
 */
export const NuXmvModule: Module<NuXmvServices, PartialLangiumServices & NuXmvAddedServices> = {
    lsp: {
        CodeLensProvider: () => new NuXmvCodeLensProvider(),
        CompletionProvider: services => new NuXmvCompletionProvider(services),
        DeclarationProvider: services => new NuXmvDeclarationProvider(services),
        DefinitionProvider: services => new NuXmvDefinitionProvider(services),
        SemanticTokenProvider: services => new NuXmvSemanticTokenProvider(services)
    },
    references: {
        Linker: services => new NuXmvLinker(services),
        ScopeComputation: services => new NuXmvScopeComputation(services),
        ScopeProvider: services => new NuXmvScopeProvider(services)
    },
    validation: {
        NuXmvValidator: () => new NuXmvValidator()
    }
};

export const NuXmvSharedModule: Module<LangiumSharedServices, PartialLangiumSharedServices> = {
    workspace: {
        WorkspaceManager: services => new NuXmvWorkspaceManager(services)
    }
};

/**
 * Create the full set of services required by Langium.
 *
 * @param context Optional module context with the LSP connection
 * @returns An object wrapping the shared services and the language-specific services
 */
export function createNuXmvServices(context: DefaultSharedModuleContext): {
    shared: LangiumSharedServices
    NuXmv: NuXmvServices
} {
    const shared = inject(
        createDefaultSharedModule(context),
        NuXmvGeneratedSharedModule,
        NuXmvSharedModule
    );
    const NuXmv = inject(
        createDefaultModule({ shared }),
        NuXmvGeneratedModule,
        NuXmvModule
    );
    shared.ServiceRegistry.register(NuXmv);
    registerValidationChecks(NuXmv);
    if (!context.connection) {
        // We don't run inside a language server
        // Therefore, initialize the configuration provider instantly
        shared.workspace.ConfigurationProvider.initialized({});
    }
    return { shared, NuXmv };
}
