import { DefaultLinker, type AstNodeDescription, type LinkingError, type ReferenceInfo } from 'langium';

const TEMPORAL_OPERATORS = ['G', 'F', 'X', 'H', 'O', 'Y', 'Z', 'AG', 'AF', 'AX', 'EG', 'EF', 'EX'];

/**
 * Gives calls to undeclared functions (`f(x)` without a FUN declaration) a clearer message,
 * since they usually are misspelled operators such as `g (p)` instead of `G (p)`.
 */
export class NuXmvLinker extends DefaultLinker {
    protected override createLinkingError(refInfo: ReferenceInfo, targetDescription?: AstNodeDescription): LinkingError {
        const error = super.createLinkingError(refInfo, targetDescription);
        if (refInfo.container.$type !== 'UserFunctionCall' || targetDescription) {
            return error;
        }
        const name = refInfo.reference.$refText;
        const operator = TEMPORAL_OPERATORS.find(candidate => candidate.toLowerCase() === name.toLowerCase());
        const hint = operator
            ? ` Did you mean the temporal operator '${operator}'? Operators are case-sensitive.`
            : ' Declare it in a FUN section.';
        return { ...error, message: `Unknown function '${name}'.${hint}` };
    }
}
