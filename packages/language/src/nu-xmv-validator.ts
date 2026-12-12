import { AstUtils, type AstNode, type ValidationAcceptor, type ValidationChecks } from 'langium';
import {
    ArrayLiteral,
    CaseExpression,
    isCaseExpression,
    isEnumType,
    ArrayType,
    IndexSegment,
    IntervalType,
    isArrayType,
    isAsyncProcessType,
    LiteralExpression,
    AsyncProcessType,
    AtExpression,
    BinaryExpression,
    BoundedTemporalExpression,
    BoundedUntilExpression,
    CaseBranch,
    ClockType,
    CompassionExpression,
    ConstArrayExpression,
    ConversionExpression,
    CtlSpecification,
    FairnessExpression,
    FunctionCallExpression,
    FunctionDeclaration,
    InitBody,
    InitConstraint,
    IntervalLiteral,
    InvarConstraint,
    InvarSpecification,
    JusticeExpression,
    LtlBound,
    LtlSpecification,
    MirrorDeclaration,
    NextBody,
    NuXmvAstType,
    ParSynthDeclaration,
    PredDeclaration,
    PslSpecification,
    TernaryExpression,
    TimeDomain,
    TransConstraint,
    Type,
    UnaryExpression,
    UrgentConstraint,
    UserFunctionCall,
    VarBodyAssign,
    VariablePath,
    isArrayLiteral,
    isBooleanType,
    isDefineBody,
    isFormalParameter,
    isFrozenVariableDeclaration,
    isIntegerType,
    isRealType,
    isReferenceExpression,
    isSignedWordType,
    isUnsignedWordType,
    isVarBody,
    isWordType
} from './generated/ast.js';
import type { NuXmvServices } from './nu-xmv-module.js';
import {
    checkAssignmentTarget,
    checkExpressionContext,
    checkModule,
    checkModuleInstantiation,
    checkProgram,
    checkSemicolon,
    type ExpressionContext
} from './nu-xmv-module-checks.js';
import { collectSymbolNames, findContainingModule, findGlobalSymbolicConstants, isTimedModel } from './nu-xmv-symbols.js';
import {
    areComparable,
    constantInteger,
    describeType,
    inferDeclaredType,
    inferExpressionType,
    inferVariablePathType,
    isAssignable,
    isBooleanLike,
    isIntegerLike,
    isNumericLike,
    leastCommonType,
    resolvePathPrefix,
    isTimeReference,
    isWordLike,
    resolvePathSymbol,
    resolvePathTargetModule,
    type SemanticType,
    wordsCompatible
} from './nu-xmv-types.js';

type BooleanConstraint = InitConstraint | InvarConstraint | TransConstraint | UrgentConstraint | FairnessExpression | JusticeExpression | PredDeclaration;
type Specification = CtlSpecification | InvarSpecification | LtlSpecification | PslSpecification;

export class NuXmvValidator {

    checkVariablePath(path: VariablePath, accept: ValidationAcceptor): void {
        const module = findContainingModule(path);
        if (!module || !path.head) {
            return;
        }
        const symbols = new Set(collectSymbolNames(module));
        // `running` only exists in programs with process instances
        const isRunning = path.head === 'running' && hasProcesses(path);
        if (!isRunning && !symbols.has(path.head) && !isSymbolicConstantReference(path) && !isTimeReference(path)) {
            accept('error', `Unknown symbol '${path.head}'.${dashHint(path.head, symbols)}`, { node: path, property: 'head' });
            return;
        }
        for (const [index, segment] of path.segments.entries()) {
            if (segment.$type === 'IndexSegment') {
                if (!this.checkIndexSegment(path, index, segment, accept)) {
                    return;
                }
                continue;
            }
            if (segment.$type !== 'DotSegment') {
                continue;
            }
            if (segment.symbol === 'running' && isAsyncProcessType(resolvePathPrefix(path, index).astType)) {
                continue;
            }
            const targetModule = resolvePathTargetModule(path, index);
            if (!targetModule) {
                // Members of module parameters and defines are only known after instantiation.
                const prefix = resolvePathSymbol(path, index);
                if (!prefix || isFormalParameter(prefix) || isDefineBody(prefix)) {
                    return;
                }
            }
            const segmentSymbols = targetModule ? new Set(collectSymbolNames(targetModule)) : undefined;
            if (!segmentSymbols?.has(segment.symbol)) {
                accept('error', `Unknown symbol '${segment.symbol}'.`, { node: segment, property: 'symbol' });
                return;
            }
        }
    }

    /** Only arrays can be indexed, with an integer or word index inside constant bounds. Returns false after an error. */
    private checkIndexSegment(path: VariablePath, index: number, segment: IndexSegment, accept: ValidationAcceptor): boolean {
        const prefix = resolvePathPrefix(path, index);
        if (prefix.semantic.kind !== 'array' && prefix.semantic.kind !== 'unknown') {
            accept('error', `Only arrays can be indexed with [ ], found ${describeType(prefix.semantic)}.`, { node: segment });
            return false;
        }
        const indexType = inferExpressionType(segment.index);
        if (!['integer', 'word', 'unknown'].includes(indexType.kind)) {
            accept('error', `Array index must be an integer or word, found ${describeType(indexType)}.`, { node: segment.index });
            return false;
        }
        const value = constantInteger(segment.index);
        if (isArrayType(prefix.astType) && value !== undefined) {
            const lower = constantInteger(prefix.astType.lower);
            const upper = constantInteger(prefix.astType.upper);
            if (lower !== undefined && upper !== undefined && (value < lower || value > upper)) {
                accept('error', `Array index ${value} is outside of the allowed range [${lower}, ${upper}].`, { node: segment.index });
                return false;
            }
        }
        return true;
    }

    /** Integer constants are limited to the C int range (manual 2.1.4). */
    checkIntegerLiteral(literal: LiteralExpression, accept: ValidationAcceptor): void {
        if (literal.number !== undefined && literal.number > MAX_INTEGER) {
            accept('error', `Integer constant ${literal.$cstNode?.text ?? literal.number} is out of range (at most ${MAX_INTEGER}).`, { node: literal });
        }
    }

    /** Range bounds in types must be constants (DEFINEs of constants are fine, variables are not). */
    checkTypeBounds(type: IntervalType | ArrayType, accept: ValidationAcceptor): void {
        for (const property of ['lower', 'upper'] as const) {
            const bound = type[property];
            const variable = bound && AstUtils.streamAst(bound).find(node => isReferenceExpression(node) && isNonConstantVariable(resolvePathSymbol(node.path)));
            if (variable) {
                accept('error', `Invalid subrange: bounds must be constants, '${variable.$cstNode?.text}' is a variable.`, { node: type, property });
            }
        }
    }

    checkFairnessRunning(node: FairnessExpression | JusticeExpression, accept: ValidationAcceptor): void {
        if (!isRunningReference(node.expression)) {
            this.checkBooleanConstraint(node, accept);
        }
    }

    checkCompassionRunning(node: CompassionExpression, accept: ValidationAcceptor): void {
        for (const property of ['first', 'second'] as const) {
            const expression = node[property];
            if (isRunningReference(expression)) {
                continue;
            }
            const type = inferExpressionType(expression);
            if (!isBooleanLike(type)) {
                accept('error', `Constraint expression must be boolean, found ${describeType(type)}.`, { node, property });
            }
        }
    }

    checkCaseBranch(branch: CaseBranch, accept: ValidationAcceptor): void {
        const conditionType = inferExpressionType(branch.condition);
        if (!isBooleanLike(conditionType)) {
            accept('error', `Case condition must be boolean, found ${describeType(conditionType)}.`, { node: branch, property: 'condition' });
        }
    }

    checkCaseResults(expression: CaseExpression | TernaryExpression, accept: ValidationAcceptor): void {
        const values = isCaseExpression(expression)
            ? expression.branches.map(branch => branch.value)
            : [expression.whenTrue, expression.whenFalse];
        let common: SemanticType | undefined;
        for (const value of values) {
            const type = inferExpressionType(value);
            if (type.kind === 'unknown') {
                return;
            }
            if (type.kind === 'array') {
                accept('error', 'Arrays cannot be the result of a case or conditional expression.', { node: value });
                return;
            }
            const next: SemanticType = common ? leastCommonType(common, type) : type;
            if (common && next.kind === 'unknown') {
                accept('error', `Incompatible result types in ${isCaseExpression(expression) ? 'case' : 'conditional'} expression: ${describeType(common)} and ${describeType(type)}.`, { node: value });
                return;
            }
            common = next;
        }
    }

    checkTernaryExpression(expression: TernaryExpression, accept: ValidationAcceptor): void {
        const conditionType = inferExpressionType(expression.condition);
        if (!isBooleanLike(conditionType)) {
            accept('error', `Condition of '?:' must be boolean, found ${describeType(conditionType)}.`, { node: expression, property: 'condition' });
        }
    }

    checkBinaryExpression(expression: BinaryExpression, accept: ValidationAcceptor): void {
        const left = inferExpressionType(expression.left);
        const right = inferExpressionType(expression.right);
        const operator = expression.operator;
        const report = (message: string) => accept('error', message, { node: expression, property: 'operator' });

        switch (operator) {
            case '&':
            case '|':
            case 'xor':
            case 'xnor':
            case '->':
            case '<->':
                // logical on booleans, bitwise on words of the same width (manual 2.2.3)
                if (!(bothBoolean(left, right) || bothWords(left, right))) {
                    report(`Operator '${operator}' requires boolean or word operands, found ${describePair(left, right)}.`);
                } else if (!wordsCompatible(left, right)) {
                    report(`Operator '${operator}' requires words of the same type, found ${describePair(left, right)}.`);
                }
                return;
            case 'U':
            case 'V':
            case 'S':
            case 'T':
                if (!isBooleanLike(left) || !isBooleanLike(right)) {
                    report(`Operator '${operator}' requires boolean operands, found ${describePair(left, right)}.`);
                }
                return;
            case 'mod':
                if (!(bothInteger(left, right) || bothWords(left, right))) {
                    report(`Operator 'mod' requires integer or word operands, found ${describePair(left, right)}.`);
                } else if (!wordsCompatible(left, right)) {
                    report(`Operator 'mod' requires words of the same type, found ${describePair(left, right)}.`);
                }
                return;
            case '+':
            case '-':
            case '*':
            case '/':
            case '<':
            case '<=':
            case '>':
            case '>=':
                // integers are implicitly converted to reals (manual 2.2.3)
                if (!(bothNumeric(left, right) || bothWords(left, right))) {
                    report(`Operator '${operator}' requires integer, real or word operands, found ${describePair(left, right)}.`);
                } else if (!wordsCompatible(left, right)) {
                    report(`Operator '${operator}' requires words of the same type, found ${describePair(left, right)}.`);
                }
                return;
            case '<<':
            case '>>':
                if (left.kind !== 'word' && left.kind !== 'unknown') {
                    report(`Operator '${operator}' requires a word as left operand, found ${describeType(left)}.`);
                } else if (!['integer', 'word', 'boolean', 'unknown'].includes(right.kind)) {
                    report(`Operator '${operator}' requires an integer or word shift amount, found ${describeType(right)}.`);
                }
                return;
            case '::':
                if (!bothWords(left, right)) {
                    report(`Operator '::' requires word operands, found ${describePair(left, right)}.`);
                }
                return;
            case '=':
            case '!=':
                if (!areComparable(left, right)) {
                    report(`Operator '${operator}' cannot compare ${describeType(left)} with ${describeType(right)}.`);
                }
                return;
            case 'in':
                if (['word', 'array', 'module'].includes(right.kind)) {
                    report(`Right-hand side of 'in' must be a set, found ${describeType(right)}.`);
                }
                return;
            default:
                return;
        }
    }

    checkUnaryExpression(expression: UnaryExpression, accept: ValidationAcceptor): void {
        const operandType = inferExpressionType(expression.operand);
        const operator = expression.operator;
        const report = (message: string) => accept('error', message, { node: expression, property: 'operator' });
        switch (operator) {
            case '!':
                if (!isBooleanLike(operandType) && operandType.kind !== 'word') {
                    report(`Operator '!' requires a boolean or word operand, found ${describeType(operandType)}.`);
                }
                return;
            case '-':
                if (!isNumericLike(operandType) && operandType.kind !== 'word') {
                    report(`Operator '-' requires an integer, real or word operand, found ${describeType(operandType)}.`);
                }
                return;
            case '+':
                if (!isNumericLike(operandType)) {
                    report(`Operator '+' requires an integer or real operand, found ${describeType(operandType)}.`);
                }
                return;
            default:
                // unary temporal operators
                if (!isBooleanLike(operandType)) {
                    report(`Operator '${operator}' requires a boolean operand, found ${describeType(operandType)}.`);
                }
                return;
        }
    }

    checkBoundedTemporalExpression(expression: BoundedTemporalExpression, accept: ValidationAcceptor): void {
        const operandType = inferExpressionType(expression.operand);
        if (!isBooleanLike(operandType)) {
            accept('error', `Operator '${expression.operator}' requires a boolean operand, found ${describeType(operandType)}.`, {
                node: expression,
                property: 'operator'
            });
        }
        this.checkRangeBounds(expression.range, expression, accept);
    }

    checkBoundedUntilExpression(expression: BoundedUntilExpression, accept: ValidationAcceptor): void {
        const left = inferExpressionType(expression.left);
        const right = inferExpressionType(expression.right);
        if (!isBooleanLike(left) || !isBooleanLike(right)) {
            accept('error', `Operator 'BU' requires boolean operands, found ${describePair(left, right)}.`, { node: expression, keyword: 'BU' });
        }
        this.checkRangeBounds(expression.range, expression, accept);
    }

    checkIntervalLiteral(expression: IntervalLiteral, accept: ValidationAcceptor): void {
        const lower = inferExpressionType(expression.lower);
        const upper = inferExpressionType(expression.upper);
        if (!isIntegerLike(lower) || !isIntegerLike(upper)) {
            accept('error', `Range bounds must be integers, found ${describePair(lower, upper)}.`, { node: expression });
        }
    }

    checkInitBody(body: InitBody, accept: ValidationAcceptor): void {
        this.checkAssignmentLike(body.var, body.initial, 'initial assignment', accept);
    }

    checkNextBody(body: NextBody, accept: ValidationAcceptor): void {
        this.checkAssignmentLike(body.var, body.next, 'next assignment', accept);
    }

    checkVarBodyAssign(body: VarBodyAssign, accept: ValidationAcceptor): void {
        this.checkAssignmentLike(body.var, body.assignment, 'assignment', accept);
    }

    checkBooleanConstraint(node: BooleanConstraint, accept: ValidationAcceptor): void {
        const type = inferExpressionType(node.expression);
        if (!isBooleanLike(type)) {
            accept('error', `Constraint expression must be boolean, found ${describeType(type)}.`, { node, property: 'expression' });
        }
    }

    checkSpecification(node: Specification, accept: ValidationAcceptor): void {
        const type = inferExpressionType(node.expression);
        if (!isBooleanLike(type)) {
            accept('error', `Specification expression must be boolean, found ${describeType(type)}.`, { node, property: 'expression' });
        }
    }

    checkMirrorDeclaration(node: MirrorDeclaration, accept: ValidationAcceptor): void {
        if (!node.var) {
            return;
        }
        const symbol = resolvePathSymbol(node.var);
        if (symbol && !isVarBody(symbol)) {
            accept('error', 'MIRROR expects a variable.', { node, property: 'var' });
        }
    }

    checkBuiltinCall(call: FunctionCallExpression, accept: ValidationAcceptor): void {
        const signature = BUILTIN_SIGNATURES[call.function];
        if (!signature) {
            return;
        }
        const expected = Array.isArray(signature) ? signature : undefined;
        if (expected && call.args.length !== expected.length) {
            accept('error', `'${call.function}' expects ${expected.length} argument${expected.length === 1 ? '' : 's'}, found ${call.args.length}.`, {
                node: call,
                property: 'function'
            });
            return;
        }
        if (!expected && call.args.length === 0) {
            accept('error', `'${call.function}' expects at least one argument.`, { node: call, property: 'function' });
            return;
        }
        call.args.forEach((argument, index) => {
            const kind = expected ? expected[index] : (signature as { variadic: ArgumentKind }).variadic;
            const type = inferExpressionType(argument);
            if (!argumentMatches(kind, type)) {
                accept('error', `Argument ${index + 1} of '${call.function}' must be ${ARGUMENT_KIND_NAMES[kind]}, found ${describeType(type)}.`, {
                    node: argument
                });
            }
        });
        if (call.function === 'READ' || call.function === 'WRITE') {
            this.checkArrayAccess(call, accept);
        }
        if ((call.function === 'time_until' || call.function === 'time_since') && !isTimedModel(call)) {
            accept('error', `'${call.function}' is only available in timed models (@TIME_DOMAIN continuous).`, { node: call, property: 'function' });
        }
        if ((call.function === 'extend' || call.function === 'resize' || call.function === 'swconst' || call.function === 'uwconst')
            && call.args.length === 2 && constantInteger(call.args[1]) === undefined) {
            accept('error', `The width argument of '${call.function}' must be an integer constant.`, { node: call.args[1] });
        }
    }

    checkConversionExpression(expression: ConversionExpression, accept: ValidationAcceptor): void {
        const type = inferExpressionType(expression.argument);
        if (expression.width !== undefined) {
            if (!isIntegerLike(type)) {
                accept('error', `'${expression.kind} word[${expression.width}]' converts an integer, found ${describeType(type)}.`, { node: expression.argument });
            }
            return;
        }
        const expectedSigned = expression.kind === 'unsigned';
        if (type.kind !== 'unknown' && (type.kind !== 'word' || (type.signed !== undefined && type.signed !== expectedSigned))) {
            accept('error', `'${expression.kind}' converts a ${expectedSigned ? 'signed' : 'unsigned'} word, found ${describeType(type)}.`, {
                node: expression.argument
            });
        }
    }

    checkConstArrayExpression(expression: ConstArrayExpression, accept: ValidationAcceptor): void {
        const arrayType = inferExpressionType(expression);
        if (expression.typeOf && arrayType.kind !== 'unknown' && (arrayType.kind !== 'array' || arrayType.index === 'range')) {
            accept('error', `CONSTARRAY requires a word-array or int-array, found ${describeType(arrayType)}.`, { node: expression, property: 'typeOf' });
            return;
        }
        if (arrayType.kind === 'array' && arrayType.element) {
            const valueType = inferExpressionType(expression.value);
            if (!isAssignable(arrayType.element, valueType)) {
                accept('error', `CONSTARRAY value of type ${describeType(valueType)} does not match element type ${describeType(arrayType.element)}.`, {
                    node: expression,
                    property: 'value'
                });
            }
        }
    }

    checkUserFunctionCall(call: UserFunctionCall, accept: ValidationAcceptor): void {
        const declaration = call.function?.ref;
        if (!declaration) {
            return;
        }
        if (call.args.length !== declaration.argumentTypes.length) {
            accept('error', `Function '${declaration.name}' expects ${declaration.argumentTypes.length} argument${declaration.argumentTypes.length === 1 ? '' : 's'}, found ${call.args.length}.`, {
                node: call,
                property: 'function'
            });
            return;
        }
        call.args.forEach((argument, index) => {
            const expected = inferDeclaredType(declaration.argumentTypes[index]);
            const actual = inferExpressionType(argument);
            if (!isAssignable(expected, actual)) {
                accept('error', `Argument ${index + 1} of '${declaration.name}' must be ${describeType(expected)}, found ${describeType(actual)}.`, { node: argument });
            }
        });
    }

    checkFunctionDeclaration(declaration: FunctionDeclaration, accept: ValidationAcceptor): void {
        // manual 2.3.5: only boolean, real, integer and word[N] are currently supported
        for (const type of [...declaration.argumentTypes, declaration.returnType]) {
            if (type && !isSupportedFunctionType(type)) {
                accept('warning', 'nuXmv currently supports only boolean, real, integer and word[N] in function signatures.', { node: type });
            }
        }
    }

    checkParSynthDeclaration(declaration: ParSynthDeclaration, accept: ValidationAcceptor): void {
        const module = findContainingModule(declaration);
        const frozen = new Set(module?.elements
            .filter(isFrozenVariableDeclaration)
            .flatMap(element => element.vars.map(variable => variable.name)) ?? []);
        declaration.parameters.forEach((parameter, index) => {
            if (!frozen.has(parameter)) {
                accept('error', `Synthesis parameter '${parameter}' must be a FROZENVAR of this module.`, { node: declaration, property: 'parameters', index });
            }
        });
        const type = inferExpressionType(declaration.expression);
        if (!isBooleanLike(type)) {
            accept('error', `Specification expression must be boolean, found ${describeType(type)}.`, { node: declaration, property: 'expression' });
        }
    }

    checkLtlBound(bound: LtlBound, accept: ValidationAcceptor): void {
        if (isTimedModel(bound)) {
            // in timed models bounds are real expressions over constants and frozen variables (manual 2.5.3)
            for (const property of ['lower', 'upper'] as const) {
                const type = inferExpressionType(bound[property]);
                if (bound[property] && !isNumericLike(type)) {
                    accept('error', `Bounds must be numeric, found ${describeType(type)}.`, { node: bound, property });
                }
            }
            return;
        }
        const lower = constantInteger(bound.lower);
        const upper = bound.infinite ? undefined : constantInteger(bound.upper);
        if (lower === undefined || (!bound.infinite && upper === undefined)) {
            accept('error', 'Bounds of LTL operators must be integer constants.', { node: bound });
            return;
        }
        if (lower < 0 || (upper !== undefined && upper < lower)) {
            accept('error', 'Bounds of LTL operators must be non-negative and ordered.', { node: bound });
        }
    }

    checkAtExpression(expression: AtExpression, accept: ValidationAcceptor): void {
        const type = inferExpressionType(expression.right);
        if (!isBooleanLike(type)) {
            accept('error', `Right-hand side of '${expression.operator}' must be boolean, found ${describeType(type)}.`, { node: expression, property: 'operator' });
        }
    }

    checkArrayLiteral(literal: ArrayLiteral, accept: ValidationAcceptor): void {
        if (isArrayLiteral(literal.$container)) {
            return;
        }
        if (arrayShape(literal) === undefined) {
            accept('error', 'Array expressions must be symmetrical: every dimension needs the same number of elements.', { node: literal });
        }
    }

    checkTimeDomain(domain: TimeDomain, accept: ValidationAcceptor): void {
        if (domain.domain !== 'continuous' && domain.domain !== 'none') {
            accept('error', `Unknown time domain '${domain.domain}', expected 'continuous' or 'none'.`, { node: domain, property: 'domain' });
        }
    }

    checkClockType(type: ClockType, accept: ValidationAcceptor): void {
        if (!isTimedModel(type)) {
            accept('error', `The clock type is only available in timed models (@TIME_DOMAIN continuous).`, { node: type });
        }
    }

    checkUrgentConstraint(constraint: UrgentConstraint, accept: ValidationAcceptor): void {
        if (!isTimedModel(constraint)) {
            accept('error', 'URGENT is only available in timed models (@TIME_DOMAIN continuous).', { node: constraint, keyword: 'URGENT' });
        }
        this.checkBooleanConstraint(constraint, accept);
    }

    checkAsyncProcessType(type: AsyncProcessType, accept: ValidationAcceptor): void {
        accept('warning', `The 'process' keyword is not supported by nuXmv (only synchronous systems are); it is NuSMV only.`, {
            node: type,
            keyword: 'process'
        });
    }

    private checkArrayAccess(call: FunctionCallExpression, accept: ValidationAcceptor): void {
        const array = inferExpressionType(call.args[0]);
        if (array.kind !== 'array') {
            return;
        }
        if (array.index === 'range') {
            accept('error', `'${call.function}' requires a word-array or int-array; index ranged arrays with [ ].`, { node: call.args[0] });
            return;
        }
        const index = inferExpressionType(call.args[1]);
        const indexOk = array.index === 'word' ? isWordLike(index) : isIntegerLike(index);
        if (!indexOk) {
            accept('error', `Index of '${call.function}' must be ${array.index === 'word' ? 'a word' : 'an integer'}, found ${describeType(index)}.`, { node: call.args[1] });
        }
        if (call.function === 'WRITE' && array.element && call.args[2]) {
            const value = inferExpressionType(call.args[2]);
            if (!isAssignable(array.element, value)) {
                accept('error', `Value of type ${describeType(value)} does not match element type ${describeType(array.element)}.`, { node: call.args[2] });
            }
        }
    }

    private checkRangeBounds(range: { lower: string, upper: string } | undefined, node: AstNode, accept: ValidationAcceptor): void {
        if (!range) {
            return;
        }
        const lower = Number.parseInt(range.lower, 10);
        const upper = Number.parseInt(range.upper, 10);
        if (lower < 0 || upper < 0 || lower > upper) {
            accept('error', `Invalid range ${range.lower}..${range.upper}: bounds must be non-negative and ordered.`, { node, property: 'range' });
        }
    }

    private checkAssignmentLike(path: VariablePath, expression: AstNode | undefined, label: string, accept: ValidationAcceptor): void {
        if (!path || !expression) {
            return;
        }
        if (!isVarBody(resolvePathSymbol(path))) {
            return;
        }
        // the type of the assigned location, e.g. the element type for `a[i]`
        const targetType = inferVariablePathType(path);
        const valueType = inferExpressionType(expression);
        if (!isAssignable(targetType, valueType)) {
            accept('error', `Invalid ${label}: cannot assign ${describeType(valueType)} to ${describeType(targetType)}.`, {
                node: expression
            });
        }
    }
}

export function registerValidationChecks(services: NuXmvServices): void {
    const registry = services.validation.ValidationRegistry;
    const validator = services.validation.NuXmvValidator;
    const checks: ValidationChecks<NuXmvAstType> = {
        VariablePath: validator.checkVariablePath,
        CaseBranch: validator.checkCaseBranch,
        TernaryExpression: [validator.checkTernaryExpression, validator.checkCaseResults],
        CaseExpression: validator.checkCaseResults,
        BinaryExpression: validator.checkBinaryExpression,
        UnaryExpression: validator.checkUnaryExpression,
        BoundedTemporalExpression: validator.checkBoundedTemporalExpression,
        BoundedUntilExpression: validator.checkBoundedUntilExpression,
        IntervalLiteral: validator.checkIntervalLiteral,
        InitBody: validator.checkInitBody,
        NextBody: validator.checkNextBody,
        VarBodyAssign: validator.checkVarBodyAssign,
        InitConstraint: validator.checkBooleanConstraint,
        InvarConstraint: validator.checkBooleanConstraint,
        TransConstraint: validator.checkBooleanConstraint,
        PredDeclaration: validator.checkBooleanConstraint,
        JusticeExpression: validator.checkFairnessRunning,
        FairnessExpression: validator.checkFairnessRunning,
        CompassionExpression: validator.checkCompassionRunning,
        CtlSpecification: validator.checkSpecification,
        InvarSpecification: validator.checkSpecification,
        LtlSpecification: validator.checkSpecification,
        PslSpecification: validator.checkSpecification,
        MirrorDeclaration: validator.checkMirrorDeclaration,
        FunctionCallExpression: validator.checkBuiltinCall,
        ConversionExpression: validator.checkConversionExpression,
        ConstArrayExpression: validator.checkConstArrayExpression,
        UserFunctionCall: validator.checkUserFunctionCall,
        FunctionDeclaration: validator.checkFunctionDeclaration,
        ParSynthDeclaration: validator.checkParSynthDeclaration,
        LtlBound: validator.checkLtlBound,
        AtExpression: validator.checkAtExpression,
        ArrayLiteral: validator.checkArrayLiteral,
        TimeDomain: validator.checkTimeDomain,
        ClockType: validator.checkClockType,
        UrgentConstraint: validator.checkUrgentConstraint,
        AsyncProcessType: validator.checkAsyncProcessType,
        LiteralExpression: validator.checkIntegerLiteral,
        IntervalType: validator.checkTypeBounds,
        ArrayType: validator.checkTypeBounds
    };
    registry.register(checks, validator);
    registry.register(structuralChecks());
}

/** Where next() and input variables may occur (manual 2.2.4, 2.3.1); PSL has its own `next` and is not checked. */
const CONTEXTS = {
    init: { label: 'INIT constraints', allowsNext: false, allowsInputs: false, temporal: 'none' },
    invar: { label: 'INVAR constraints', allowsNext: false, allowsInputs: true, temporal: 'none' },
    trans: { label: 'TRANS constraints', allowsNext: true, allowsInputs: true, temporal: 'none' },
    urgent: { label: 'URGENT constraints', allowsNext: true, allowsInputs: true, temporal: 'none' },
    fairness: { label: 'fairness constraints', allowsNext: false, allowsInputs: true, temporal: 'none' },
    ctl: { label: 'CTL specifications', allowsNext: false, allowsInputs: false, temporal: 'ctl' },
    compute: { label: 'COMPUTE specifications', allowsNext: false, allowsInputs: false, temporal: 'ctl' },
    invarspec: { label: 'INVARSPEC specifications', allowsNext: true, allowsInputs: true, temporal: 'none' },
    ltl: { label: 'LTL specifications', allowsNext: true, allowsInputs: true, temporal: 'ltl' },
    define: { label: 'DEFINE declarations', allowsNext: true, allowsInputs: true, temporal: 'none' },
    initAssignment: { label: 'init() assignments', allowsNext: false, allowsInputs: false, temporal: 'none' },
    invarAssignment: { label: `invariant assignments ('x := ...')`, allowsNext: false, allowsInputs: true, temporal: 'none' },
    nextAssignment: { label: 'next() assignments', allowsNext: true, allowsInputs: true, temporal: 'none' },
    pred: { label: 'PRED declarations', allowsNext: false, allowsInputs: true, temporal: 'none' }
} satisfies Record<string, ExpressionContext>;

function structuralChecks(): ValidationChecks<NuXmvAstType> {
    return {
        NuXmvModel: checkProgram,
        Module: checkModule,
        SyncProcessType: checkModuleInstantiation,
        AsyncProcessType: checkModuleInstantiation,
        InitConstraint: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.init, accept),
        InvarConstraint: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.invar, accept),
        TransConstraint: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.trans, accept),
        UrgentConstraint: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.urgent, accept),
        FairnessExpression: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.fairness, accept),
        JusticeExpression: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.fairness, accept),
        CompassionExpression: (node, accept) => checkExpressionContext([node.first, node.second], CONTEXTS.fairness, accept),
        CtlSpecification: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.ctl, accept),
        ComputeSpecification: (node, accept) => checkExpressionContext([node.first, node.second], CONTEXTS.compute, accept),
        InvarSpecification: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.invarspec, accept),
        LtlSpecification: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.ltl, accept),
        ParSynthDeclaration: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.ltl, accept),
        PredDeclaration: (node, accept) => checkExpressionContext([node.expression], CONTEXTS.pred, accept),
        DefineBody: [
            checkSemicolon,
            (node, accept) => checkExpressionContext([node.assignment, node.arrayValue], CONTEXTS.define, accept)
        ],
        VarBody: checkSemicolon,
        ConstantsDeclaration: checkSemicolon,
        FunctionDeclaration: checkSemicolon,
        InitBody: [
            checkAssignmentTarget,
            checkSemicolon,
            (node, accept) => checkExpressionContext([node.initial], CONTEXTS.initAssignment, accept)
        ],
        NextBody: [
            checkAssignmentTarget,
            checkSemicolon,
            (node, accept) => checkExpressionContext([node.next], CONTEXTS.nextAssignment, accept)
        ],
        VarBodyAssign: [
            checkAssignmentTarget,
            checkSemicolon,
            (node, accept) => checkExpressionContext([node.assignment], CONTEXTS.invarAssignment, accept)
        ]
    };
}

type ArgumentKind = 'numeric' | 'integer' | 'boolean' | 'word' | 'array' | 'any' | 'convertible';

const ARGUMENT_KIND_NAMES: Record<ArgumentKind, string> = {
    numeric: 'an integer or real',
    integer: 'an integer',
    boolean: 'a boolean',
    word: 'a word',
    array: 'a word-array or int-array',
    any: 'any value',
    convertible: 'an integer, boolean or word'
};

/** Argument kinds of the built-in functions (manual 2.2.3, 2.2.5 and appendix B). */
const BUILTIN_SIGNATURES: Record<string, ArgumentKind[] | { variadic: ArgumentKind }> = {
    word1: ['boolean'],
    bool: ['convertible'],
    toint: ['convertible'],
    abs: ['numeric'],
    sin: ['numeric'],
    cos: ['numeric'],
    exp: ['numeric'],
    tan: ['numeric'],
    ln: ['numeric'],
    asin: ['numeric'],
    acos: ['numeric'],
    atan: ['numeric'],
    sqrt: ['numeric'],
    floor: ['numeric'],
    max: ['numeric', 'numeric'],
    min: ['numeric', 'numeric'],
    pow: ['numeric', 'numeric'],
    extend: ['word', 'integer'],
    resize: ['word', 'integer'],
    sizeof: ['word'],
    swconst: ['integer', 'integer'],
    uwconst: ['integer', 'integer'],
    count: { variadic: 'boolean' },
    READ: ['array', 'any'],
    WRITE: ['array', 'any', 'any'],
    time_until: ['boolean'],
    time_since: ['boolean']
};

function argumentMatches(kind: ArgumentKind, type: SemanticType): boolean {
    if (type.kind === 'unknown') {
        return true;
    }
    switch (kind) {
        case 'numeric':
            return isNumericLike(type);
        case 'integer':
            return type.kind === 'integer';
        case 'boolean':
            return type.kind === 'boolean';
        case 'word':
            return type.kind === 'word';
        case 'array':
            return type.kind === 'array';
        case 'convertible':
            return type.kind === 'integer' || type.kind === 'boolean' || type.kind === 'word';
        case 'any':
            return true;
    }
}

function isSupportedFunctionType(type: Type): boolean {
    return isBooleanType(type) || isRealType(type) || isIntegerType(type)
        || isWordType(type) || isUnsignedWordType(type) || isSignedWordType(type);
}

/** The dimensions of a nested array literal, or undefined if it is not symmetrical. */
function arrayShape(element: unknown): number[] | undefined {
    if (!isArrayLiteral(element)) {
        return [];
    }
    const shapes = element.elements.map(arrayShape);
    const first = shapes[0];
    if (first === undefined || shapes.some(shape => shape === undefined || shape.join(',') !== first.join(','))) {
        return undefined;
    }
    return [element.elements.length, ...first];
}

function bothBoolean(left: SemanticType, right: SemanticType): boolean {
    return isBooleanLike(left) && isBooleanLike(right);
}

function bothNumeric(left: SemanticType, right: SemanticType): boolean {
    return isNumericLike(left) && isNumericLike(right);
}

function bothInteger(left: SemanticType, right: SemanticType): boolean {
    return isIntegerLike(left) && isIntegerLike(right);
}

function bothWords(left: SemanticType, right: SemanticType): boolean {
    return (left.kind === 'word' || left.kind === 'unknown') && (right.kind === 'word' || right.kind === 'unknown')
        && (left.kind === 'word' || right.kind === 'word');
}

function describePair(left: SemanticType, right: SemanticType): string {
    return `${describeType(left)} and ${describeType(right)}`;
}

/**
 * Identifiers may contain '-', so `x-1` is a single (unknown) identifier rather than a subtraction.
 */
function dashHint(name: string, symbols: Set<string>): string {
    const dash = name.indexOf('-');
    if (dash <= 0 || !symbols.has(name.slice(0, dash))) {
        return '';
    }
    return ` Identifiers may contain '-'; write '${name.slice(0, dash)} - ${name.slice(dash + 1)}' for a subtraction.`;
}

const MAX_INTEGER = 2 ** 31 - 1;

/** nuXmv turns variables with a single possible value (e.g. `n : {1000}`) into constants. */
function isNonConstantVariable(symbol: unknown): boolean {
    if (!isVarBody(symbol)) {
        return false;
    }
    return !(isEnumType(symbol.type) && symbol.type.values.length === 1);
}

function hasProcesses(node: AstNode): boolean {
    return AstUtils.streamAst(AstUtils.findRootNode(node)).some(isAsyncProcessType);
}

function isSymbolicConstantReference(path: VariablePath): boolean {
    return path.segments.length === 0 && findGlobalSymbolicConstants(path, path.head).length > 0;
}

function isRunningReference(node: unknown): boolean {
    return isReferenceExpression(node) && node.path?.head === 'running' && node.path.segments.length === 0;
}
