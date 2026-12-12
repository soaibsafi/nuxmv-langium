import { AstUtils, type AstNode } from 'langium';
import {
    BinaryExpression,
    EnumType,
    EnumValue,
    Expression,
    FunctionCallExpression,
    InitBody,
    isArrayLiteral,
    isArrayType,
    isAsyncProcessType,
    isAtExpression,
    isBinaryExpression,
    isBooleanEnumValue,
    isBooleanType,
    isBoundedTemporalExpression,
    isBoundedUntilExpression,
    isCaseBranch,
    isCaseExpression,
    isClockType,
    isConstArrayExpression,
    isConversionExpression,
    isDefineBody,
    isEnumType,
    isEnumValue,
    isFormalParameter,
    isFunctionCallExpression,
    isGroupedExpression,
    isInitBody,
    isIntArrayType,
    isIntegerEnumValue,
    isIntegerType,
    isIntervalLiteral,
    isIntervalType,
    isLiteralExpression,
    isNextBody,
    isNextCallExpression,
    isRealType,
    isReferenceExpression,
    isSetExpression,
    isSignedWordType,
    isSyncProcessType,
    isTernaryExpression,
    isUnaryExpression,
    isUnsignedWordType,
    isUntilCtlExpression,
    isUserFunctionCall,
    isVarBody,
    isVarBodyAssign,
    isWordArrayType,
    isWordLiteral,
    isWordType,
    LiteralExpression,
    Module,
    NextBody,
    ReferenceExpression,
    Type,
    UnaryExpression,
    VarBodyAssign,
    VariablePath
} from './generated/ast.js';
import {
    collectModuleSymbols,
    enumTypeOf,
    findContainingModule,
    findGlobalSymbolicConstants,
    isTimedModel,
    NuXmvSymbol,
    SymbolicConstant
} from './nu-xmv-symbols.js';

export type EnumSemanticType = { kind: 'enum'; values?: Set<string>; hasIntegers?: boolean };
export type WordSemanticType = { kind: 'word'; signed?: boolean; width?: number };

/** `index` distinguishes ranged arrays, word-arrays (manual 2.1.8) and int-arrays (2.1.9). */
export type ArraySemanticType = { kind: 'array'; element?: SemanticType; index?: 'range' | 'word' | 'integer' };

export type SemanticType =
    | { kind: 'boolean' }
    | { kind: 'integer' }
    | { kind: 'real' }
    | EnumSemanticType
    | WordSemanticType
    | ArraySemanticType
    | { kind: 'module' }
    | { kind: 'set'; element: SemanticType }
    | { kind: 'unknown' };

const BOOLEAN_TYPE: SemanticType = { kind: 'boolean' };
const INTEGER_TYPE: SemanticType = { kind: 'integer' };
const REAL_TYPE: SemanticType = { kind: 'real' };
const MODULE_TYPE: SemanticType = { kind: 'module' };
const UNKNOWN_TYPE: SemanticType = { kind: 'unknown' };

const BOOLEAN_BINARY_OPERATORS = new Set(['&', '|', 'xor', 'xnor', '->', '<->']);
const TEMPORAL_BINARY_OPERATORS = new Set(['U', 'V', 'S', 'T']);
const COMPARISON_OPERATORS = new Set(['=', '!=', '<', '<=', '>', '>=']);
const ARITHMETIC_OPERATORS = new Set(['+', '-', '*', '/', 'mod']);
const SHIFT_OPERATORS = new Set(['<<', '>>']);
const TEMPORAL_UNARY_OPERATORS = new Set(['EG', 'EX', 'EF', 'AG', 'AX', 'AF', 'X', 'G', 'F', 'Y', 'Z', 'H', 'O']);

export function describeType(type: SemanticType): string {
    switch (type.kind) {
        case 'boolean':
        case 'integer':
        case 'real':
        case 'module':
        case 'unknown':
            return type.kind;
        case 'array':
            return type.index === 'word' ? 'word-array' : type.index === 'integer' ? 'int-array' : 'array';
        case 'word': {
            const sign = type.signed === undefined ? '' : type.signed ? 'signed ' : 'unsigned ';
            return type.width === undefined ? `${sign}word` : `${sign}word[${type.width}]`;
        }
        case 'enum':
            return 'enumeration';
        case 'set':
            return `${describeType(type.element)} set`;
    }
}

export function isBooleanLike(type: SemanticType): boolean {
    return type.kind === 'boolean' || type.kind === 'unknown';
}

export function isIntegerLike(type: SemanticType): boolean {
    return type.kind === 'integer' || type.kind === 'unknown';
}

export function isWordLike(type: SemanticType): boolean {
    return type.kind === 'word' || type.kind === 'unknown';
}

/** integer or real (integers are implicitly converted to reals, manual 2.1.11). */
export function isNumericLike(type: SemanticType): boolean {
    return type.kind === 'integer' || type.kind === 'real' || type.kind === 'unknown';
}

function isNumeric(type: SemanticType): boolean {
    return type.kind === 'integer' || type.kind === 'real';
}

/** Two word types are compatible unless both widths (or both signedness flags) are known and differ. */
export function wordsCompatible(left: SemanticType, right: SemanticType): boolean {
    if (left.kind !== 'word' || right.kind !== 'word') {
        return true;
    }
    if (left.width !== undefined && right.width !== undefined && left.width !== right.width) {
        return false;
    }
    if (left.signed !== undefined && right.signed !== undefined && left.signed !== right.signed) {
        return false;
    }
    return true;
}

// ---------------------------------------------------------------------------
// Declared types
// ---------------------------------------------------------------------------

export function inferDeclaredType(type: Type | undefined): SemanticType {
    if (!type) {
        return UNKNOWN_TYPE;
    }
    if (isBooleanType(type)) {
        return BOOLEAN_TYPE;
    }
    if (isIntervalType(type) || isIntegerType(type)) {
        return INTEGER_TYPE;
    }
    if (isRealType(type) || isClockType(type)) {
        // clock is implicitly converted to real (manual 2.2.1)
        return REAL_TYPE;
    }
    if (isWordArrayType(type)) {
        return { kind: 'array', element: inferDeclaredType(type.type), index: 'word' };
    }
    if (isIntArrayType(type)) {
        return { kind: 'array', element: inferDeclaredType(type.type), index: 'integer' };
    }
    if (isEnumType(type)) {
        return enumDeclarationType(type);
    }
    if (isWordType(type) || isUnsignedWordType(type)) {
        return { kind: 'word', signed: false, width: parseWidth(type.width) };
    }
    if (isSignedWordType(type)) {
        return { kind: 'word', signed: true, width: parseWidth(type.width) };
    }
    if (isArrayType(type)) {
        return { kind: 'array', element: inferDeclaredType(type.type), index: 'range' };
    }
    if (isSyncProcessType(type) || isAsyncProcessType(type)) {
        return MODULE_TYPE;
    }
    return UNKNOWN_TYPE;
}

/**
 * Enumerations of integers only have type integer, enumerations of TRUE/FALSE only are boolean,
 * otherwise they are symbolic or integers-and-symbolic enumerations (manual 2.1.2).
 */
function enumDeclarationType(type: EnumType): SemanticType {
    const values = type.values ?? [];
    if (values.length > 0 && values.every(isIntegerEnumValue)) {
        return INTEGER_TYPE;
    }
    if (values.length > 0 && values.every(isBooleanEnumValue)) {
        return BOOLEAN_TYPE;
    }
    return {
        kind: 'enum',
        values: new Set(values.filter(isEnumValue).map(value => value.name)),
        hasIntegers: values.some(isIntegerEnumValue)
    };
}

function parseWidth(width: string | undefined): number | undefined {
    const parsed = width === undefined ? NaN : Number.parseInt(width, 10);
    return Number.isNaN(parsed) ? undefined : parsed;
}

/** Type of a word constant such as 0ub8_1010, 0sd8_12 or 0h_ff (manual 2.2.2). */
export function wordLiteralType(text: string | undefined): WordSemanticType {
    const match = /^0([us]?)([bBoOdDhH])(\d*)_(.*)$/.exec(text ?? '');
    if (!match) {
        return { kind: 'word' };
    }
    const [, sign, base, width, value] = match;
    const signed = sign === 's';
    if (width) {
        return { kind: 'word', signed, width: Number.parseInt(width, 10) };
    }
    const digits = value.replace(/_/g, '').length;
    switch (base.toLowerCase()) {
        case 'b':
            return { kind: 'word', signed, width: digits };
        case 'o':
            return { kind: 'word', signed, width: digits * 3 };
        case 'h':
            return { kind: 'word', signed, width: digits * 4 };
        default:
            return { kind: 'word', signed };
    }
}

// ---------------------------------------------------------------------------
// Assignability and comparability
// ---------------------------------------------------------------------------

/**
 * Whether a value of type `value` may be assigned to a variable of type `target` with `:=`.
 * Set-typed values are allowed (non-deterministic assignment). Enumeration values must be
 * within the target's range when both ranges are known.
 */
export function isAssignable(target: SemanticType, value: SemanticType): boolean {
    if (target.kind === 'unknown' || value.kind === 'unknown') {
        return true;
    }
    if (value.kind === 'set') {
        return target.kind === 'set'
            ? isAssignable(target.element, value.element)
            : isAssignable(target, value.element);
    }
    switch (target.kind) {
        case 'boolean':
        case 'integer':
        case 'module':
            return value.kind === target.kind;
        case 'real':
            return isNumeric(value);
        case 'enum':
            if (value.kind === 'integer') {
                return !!target.hasIntegers;
            }
            return value.kind === 'enum' && enumValuesWithin(target, value);
        case 'word':
            return value.kind === 'word' && wordsCompatible(target, value);
        case 'array':
            return value.kind === 'array'
                && (!target.element || !value.element || isAssignable(target.element, value.element));
        case 'set':
            return isAssignable(target.element, value);
    }
}

/** Whether `=` / `!=` may compare the two types (manual 2.2.3). Set types are not comparable. */
export function areComparable(left: SemanticType, right: SemanticType): boolean {
    if (left.kind === 'unknown' || right.kind === 'unknown') {
        return true;
    }
    if (left.kind === 'set' || right.kind === 'set') {
        return false;
    }
    if (isNumeric(left) && isNumeric(right)) {
        return true;
    }
    if (left.kind === 'enum' && right.kind === 'integer') {
        return !!left.hasIntegers;
    }
    if (left.kind === 'integer' && right.kind === 'enum') {
        return !!right.hasIntegers;
    }
    if (left.kind !== right.kind) {
        return false;
    }
    return wordsCompatible(left, right);
}

function enumValuesWithin(target: EnumSemanticType, value: EnumSemanticType): boolean {
    if (!target.values || !value.values) {
        return true;
    }
    for (const item of value.values) {
        if (!target.values.has(item)) {
            return false;
        }
    }
    return true;
}

/** The least type both branches of a case / ternary expression can be converted to. */
export function leastCommonType(left: SemanticType, right: SemanticType): SemanticType {
    if (left.kind === 'unknown' || right.kind === 'unknown') {
        return UNKNOWN_TYPE;
    }
    if (left.kind === 'set' || right.kind === 'set') {
        const element = leastCommonType(elementOf(left), elementOf(right));
        return element.kind === 'unknown' ? UNKNOWN_TYPE : { kind: 'set', element };
    }
    if (left.kind === 'enum' && right.kind === 'enum') {
        return {
            kind: 'enum',
            values: left.values && right.values ? new Set([...left.values, ...right.values]) : undefined,
            hasIntegers: left.hasIntegers || right.hasIntegers
        };
    }
    if (left.kind === 'enum' && right.kind === 'integer') {
        return { ...left, hasIntegers: true };
    }
    if (left.kind === 'integer' && right.kind === 'enum') {
        return { ...right, hasIntegers: true };
    }
    if (isNumeric(left) && isNumeric(right)) {
        return left.kind === 'real' || right.kind === 'real' ? REAL_TYPE : INTEGER_TYPE;
    }
    if (left.kind !== right.kind) {
        return UNKNOWN_TYPE;
    }
    if (left.kind === 'word' && right.kind === 'word') {
        return wordsCompatible(left, right) ? mergeWords(left, right) : UNKNOWN_TYPE;
    }
    return left;
}

function elementOf(type: SemanticType): SemanticType {
    return type.kind === 'set' ? type.element : type;
}

function mergeWords(left: WordSemanticType, right: WordSemanticType): WordSemanticType {
    return {
        kind: 'word',
        signed: left.signed ?? right.signed,
        width: left.width ?? right.width
    };
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export function inferExpressionType(expression: AstNode | undefined, seenDefines: Set<string> = new Set()): SemanticType {
    if (!expression) {
        return UNKNOWN_TYPE;
    }
    if (isBinaryExpression(expression)) {
        return inferBinaryExpressionType(expression, seenDefines);
    }
    if (isUnaryExpression(expression)) {
        return inferUnaryExpressionType(expression, seenDefines);
    }
    if (isBoundedTemporalExpression(expression) || isBoundedUntilExpression(expression) || isUntilCtlExpression(expression)) {
        return BOOLEAN_TYPE;
    }
    if (isTernaryExpression(expression)) {
        return leastCommonType(
            inferExpressionType(expression.whenTrue, seenDefines),
            inferExpressionType(expression.whenFalse, seenDefines)
        );
    }
    if (isGroupedExpression(expression) || isNextCallExpression(expression)) {
        return inferExpressionType(expression.expression, seenDefines);
    }
    if (isCaseExpression(expression)) {
        return combineAll(expression.branches.map(branch => inferExpressionType(branch.value, seenDefines)));
    }
    if (isSetExpression(expression)) {
        if (expression.elements.length === 1) {
            // nuXmv treats a one-element set {a} as the value a (e.g. `s = {a}` is legal)
            return inferExpressionType(expression.elements[0], seenDefines);
        }
        const element = combineAll(expression.elements.map(element => elementOf(inferExpressionType(element, seenDefines))));
        return { kind: 'set', element };
    }
    if (isIntervalLiteral(expression)) {
        return { kind: 'set', element: INTEGER_TYPE };
    }
    if (isFunctionCallExpression(expression)) {
        return inferBuiltinCallType(expression, seenDefines);
    }
    if (isConversionExpression(expression)) {
        const argument = inferExpressionType(expression.argument, seenDefines);
        const signed = expression.kind === 'signed';
        if (expression.width !== undefined) {
            return { kind: 'word', signed, width: parseWidth(expression.width) };
        }
        return { kind: 'word', signed, width: argument.kind === 'word' ? argument.width : undefined };
    }
    if (isConstArrayExpression(expression)) {
        if (expression.typeOf) {
            return inferVariablePathType(expression.typeOf.variable, seenDefines);
        }
        return inferDeclaredType(expression.arrayType);
    }
    if (isUserFunctionCall(expression)) {
        return inferDeclaredType(expression.function?.ref?.returnType);
    }
    if (isAtExpression(expression)) {
        return inferExpressionType(expression.left, seenDefines);
    }
    if (isArrayLiteral(expression)) {
        return {
            kind: 'array',
            element: combineAll(expression.elements.map(element => inferExpressionType(element, seenDefines))),
            index: 'range'
        };
    }
    if (isReferenceExpression(expression)) {
        return inferReferenceType(expression, seenDefines);
    }
    if (isLiteralExpression(expression)) {
        return inferLiteralType(expression);
    }
    if (isWordLiteral(expression)) {
        return wordLiteralType(expression.value);
    }
    return UNKNOWN_TYPE;
}

const REAL_FUNCTIONS = new Set(['sin', 'cos', 'exp', 'tan', 'ln', 'asin', 'acos', 'atan', 'sqrt', 'time_until', 'time_since']);

function inferBuiltinCallType(call: FunctionCallExpression, seenDefines: Set<string>): SemanticType {
    const argumentType = (index: number) => inferExpressionType(call.args[index], seenDefines);
    const name = call.function;
    if (REAL_FUNCTIONS.has(name)) {
        return REAL_TYPE;
    }
    switch (name) {
        case 'bool':
            return BOOLEAN_TYPE;
        case 'toint':
        case 'floor':
        case 'sizeof':
        case 'count':
            return INTEGER_TYPE;
        case 'word1':
            return { kind: 'word', signed: false, width: 1 };
        case 'abs':
            return argumentType(0).kind === 'real' ? REAL_TYPE : argumentType(0).kind === 'integer' ? INTEGER_TYPE : UNKNOWN_TYPE;
        case 'max':
        case 'min':
        case 'pow': {
            const left = argumentType(0);
            const right = argumentType(1);
            if (!isNumeric(left) || !isNumeric(right)) {
                return UNKNOWN_TYPE;
            }
            return left.kind === 'real' || right.kind === 'real' ? REAL_TYPE : INTEGER_TYPE;
        }
        case 'extend': {
            const word = argumentType(0);
            const amount = constantInteger(call.args[1]);
            return word.kind === 'word'
                ? { kind: 'word', signed: word.signed, width: word.width !== undefined && amount !== undefined ? word.width + amount : undefined }
                : UNKNOWN_TYPE;
        }
        case 'resize': {
            const word = argumentType(0);
            return word.kind === 'word' ? { kind: 'word', signed: word.signed, width: constantInteger(call.args[1]) } : UNKNOWN_TYPE;
        }
        case 'swconst':
        case 'uwconst':
            return { kind: 'word', signed: name === 'swconst', width: constantInteger(call.args[1]) };
        case 'READ': {
            const array = argumentType(0);
            return array.kind === 'array' && array.element ? array.element : UNKNOWN_TYPE;
        }
        case 'WRITE':
            return argumentType(0);
        default:
            return UNKNOWN_TYPE;
    }
}

/** The value of an integer constant expression such as `3` or `-3`, if it is one. */
export function constantInteger(expression: AstNode | undefined): number | undefined {
    if (isLiteralExpression(expression) && expression.number !== undefined) {
        return expression.number;
    }
    if (isGroupedExpression(expression)) {
        return constantInteger(expression.expression);
    }
    if (isUnaryExpression(expression) && (expression.operator === '-' || expression.operator === '+')) {
        const operand = constantInteger(expression.operand);
        return operand === undefined ? undefined : expression.operator === '-' ? -operand : operand;
    }
    return undefined;
}

function combineAll(types: SemanticType[]): SemanticType {
    if (types.length === 0) {
        return UNKNOWN_TYPE;
    }
    return types.slice(1).reduce(leastCommonType, types[0]);
}

function inferBinaryExpressionType(expression: BinaryExpression, seenDefines: Set<string>): SemanticType {
    const operator = expression.operator;
    if (TEMPORAL_BINARY_OPERATORS.has(operator) || COMPARISON_OPERATORS.has(operator) || operator === 'in') {
        return BOOLEAN_TYPE;
    }
    const left = inferExpressionType(expression.left, seenDefines);
    const right = inferExpressionType(expression.right, seenDefines);
    if (BOOLEAN_BINARY_OPERATORS.has(operator)) {
        return left.kind === 'word' && right.kind === 'word' ? mergeWords(left, right) : BOOLEAN_TYPE;
    }
    if (ARITHMETIC_OPERATORS.has(operator)) {
        if (left.kind === 'word' && right.kind === 'word') {
            return mergeWords(left, right);
        }
        if (left.kind === 'word' || right.kind === 'word') {
            return left.kind === 'word' ? left : right;
        }
        return left.kind === 'real' || right.kind === 'real' ? REAL_TYPE : INTEGER_TYPE;
    }
    if (SHIFT_OPERATORS.has(operator)) {
        return left.kind === 'word' ? left : UNKNOWN_TYPE;
    }
    if (operator === '::') {
        const width = left.kind === 'word' && right.kind === 'word' && left.width !== undefined && right.width !== undefined
            ? left.width + right.width
            : undefined;
        return { kind: 'word', signed: false, width };
    }
    if (operator === 'union') {
        const element = leastCommonType(elementOf(left), elementOf(right));
        return { kind: 'set', element };
    }
    return UNKNOWN_TYPE;
}

function inferUnaryExpressionType(expression: UnaryExpression, seenDefines: Set<string>): SemanticType {
    if (TEMPORAL_UNARY_OPERATORS.has(expression.operator)) {
        return BOOLEAN_TYPE;
    }
    const operand = inferExpressionType(expression.operand, seenDefines);
    if (operand.kind === 'word' || (operand.kind === 'real' && expression.operator !== '!')) {
        return operand;
    }
    return expression.operator === '!' ? BOOLEAN_TYPE : INTEGER_TYPE;
}

function inferLiteralType(expression: LiteralExpression): SemanticType {
    if (expression.number !== undefined) {
        return INTEGER_TYPE;
    }
    if (expression.real !== undefined || expression.value === 'pi') {
        return REAL_TYPE;
    }
    if (expression.value === 'TRUE' || expression.value === 'FALSE') {
        return BOOLEAN_TYPE;
    }
    return UNKNOWN_TYPE;
}

function inferReferenceType(expression: ReferenceExpression, seenDefines: Set<string>): SemanticType {
    const type = inferVariablePathType(expression.path, seenDefines);
    if (type.kind !== 'unknown' || expression.path.segments.length > 0) {
        return type;
    }
    const constant = resolveSymbolicConstant(expression.path);
    return constant ? symbolicConstantType(constant) : type;
}

function symbolicConstantType(constant: SymbolicConstant): SemanticType {
    return { kind: 'enum', values: new Set([constant.name]) };
}

// ---------------------------------------------------------------------------
// Paths and symbols
// ---------------------------------------------------------------------------

type PathState = {
    symbol?: NuXmvSymbol
    astType?: Type
    semantic: SemanticType
};

export function resolveSymbol(path: VariablePath): NuXmvSymbol | undefined {
    return resolvePathState(path, new Set()).symbol;
}

export function resolvePathSymbol(path: VariablePath, segmentCount: number = path.segments.length): NuXmvSymbol | undefined {
    return resolvePathState(path, new Set(), segmentCount).symbol;
}

export function resolvePathTargetModule(path: VariablePath, segmentCount: number = path.segments.length): Module | undefined {
    const state = resolvePathState(path, new Set(), segmentCount);
    return state.astType ? moduleFromType(state.astType) : undefined;
}

export function inferVariablePathType(path: VariablePath, seenDefines: Set<string> = new Set()): SemanticType {
    return resolvePathState(path, seenDefines).semantic;
}

/**
 * Resolves a bare identifier that is not a module-local symbol to a symbolic constant.
 * Constants expected by the surrounding comparison / assignment are preferred, then any
 * constant declared in the program (symbolic constants are global, manual 2.3.15).
 */
export function resolveSymbolicConstant(path: VariablePath): SymbolicConstant | undefined {
    if (path.segments.length > 0) {
        return undefined;
    }
    return resolveContextualEnumLiteral(path) ?? findGlobalSymbolicConstants(path, path.head)[0];
}

export function resolveContextualEnumLiteral(path: VariablePath, seenDefines: Set<string> = new Set()): EnumValue | undefined {
    if (path.segments.length > 0) {
        return undefined;
    }
    for (const enumType of collectExpectedEnumDeclarations(path, seenDefines)) {
        const value = enumType.values.find((candidate): candidate is EnumValue => isEnumValue(candidate) && candidate.name === path.head);
        if (value) {
            return value;
        }
    }
    return undefined;
}

/** The resolved symbol, declared type and semantic type of the first `segmentCount` segments of a path. */
export function resolvePathPrefix(path: VariablePath, segmentCount: number): { symbol?: NuXmvSymbol, astType?: Type, semantic: SemanticType } {
    return resolvePathState(path, new Set(), segmentCount);
}

function resolvePathState(path: VariablePath, seenDefines: Set<string>, segmentCount: number = path.segments.length): PathState {
    const module = findContainingModule(path);
    if (!module) {
        return { semantic: UNKNOWN_TYPE };
    }
    const symbol = collectModuleSymbols(module).find(candidate => candidate.name === path.head);
    let current: PathState;
    if (!symbol && path.head === 'running') {
        current = { semantic: BOOLEAN_TYPE };
    } else if (!symbol && isTimeReference(path)) {
        current = { semantic: REAL_TYPE };
    } else {
        current = symbolToState(symbol, seenDefines);
    }
    for (const segment of path.segments.slice(0, segmentCount)) {
        current = resolveSegmentState(current, segment, seenDefines);
        if (!current.symbol && current.semantic.kind === 'unknown' && !current.astType) {
            break;
        }
    }
    // process instance names are the values of the process selector (`running` is `_process_selector_ = p`)
    if (segmentCount === 0 && isVarBody(symbol) && isAsyncProcessType(symbol.type)) {
        return { ...current, semantic: { kind: 'enum', values: new Set([symbol.name]) } };
    }
    return current;
}

/** `time` is a built-in clock variable of timed models (manual 2.4.2). */
export function isTimeReference(path: VariablePath): boolean {
    return path.head === 'time' && path.segments.length === 0 && isTimedModel(path);
}

function resolveSegmentState(current: PathState, segment: VariablePath['segments'][number], seenDefines: Set<string>): PathState {
    switch (segment.$type) {
        case 'DotSegment':
            if (!current.astType) {
                return { semantic: UNKNOWN_TYPE };
            }
            return symbolToState(resolveTypeMember(current.astType, segment.symbol), seenDefines);
        case 'IndexSegment':
            if (current.astType && isArrayType(current.astType)) {
                return typeToState(current.astType.type, current.symbol);
            }
            if (current.semantic.kind === 'array' && current.semantic.element) {
                // array DEFINEs, and word-/int-arrays indexed directly
                return { symbol: current.symbol, semantic: current.semantic.element };
            }
            return { semantic: UNKNOWN_TYPE };
        case 'SliceSegment': {
            if (current.semantic.kind !== 'word') {
                return { semantic: UNKNOWN_TYPE };
            }
            const high = Number.parseInt(segment.start, 10);
            const low = Number.parseInt(segment.end, 10);
            const width = Number.isNaN(high) || Number.isNaN(low) ? undefined : Math.abs(high - low) + 1;
            return { symbol: current.symbol, semantic: { kind: 'word', signed: false, width } };
        }
        default:
            return { semantic: UNKNOWN_TYPE };
    }
}

function resolveTypeMember(type: Type | undefined, member: string): NuXmvSymbol | undefined {
    const targetModule = moduleFromType(type);
    if (!targetModule) {
        return undefined;
    }
    return collectModuleSymbols(targetModule).find(symbol => symbol.name === member);
}

function moduleFromType(type: Type | undefined): Module | undefined {
    if (isSyncProcessType(type) || isAsyncProcessType(type)) {
        return type.module?.ref;
    }
    return undefined;
}

function symbolToState(symbol: NuXmvSymbol | undefined, seenDefines: Set<string>): PathState {
    if (!symbol) {
        return { semantic: UNKNOWN_TYPE };
    }
    if (isVarBody(symbol)) {
        return typeToState(symbol.type, symbol);
    }
    if (isEnumValue(symbol)) {
        return { symbol, semantic: symbolicConstantType(symbol) };
    }
    if (symbol.$type === 'ConstantSymbol') {
        return { symbol, semantic: symbolicConstantType(symbol as SymbolicConstant) };
    }
    if (isDefineBody(symbol)) {
        if (seenDefines.has(symbol.name)) {
            return { symbol, semantic: UNKNOWN_TYPE };
        }
        const nextSeen = new Set(seenDefines);
        nextSeen.add(symbol.name);
        let semantic = inferExpressionType(symbol.assignment ?? symbol.arrayValue, nextSeen);
        // element-wise array DEFINEs (d[0] := …) are indexed like arrays
        for (let i = 0; i < symbol.indices.length; i++) {
            semantic = { kind: 'array', element: semantic, index: 'range' };
        }
        return { symbol, semantic };
    }
    if (isFormalParameter(symbol)) {
        return { symbol, semantic: UNKNOWN_TYPE };
    }
    return { symbol, semantic: UNKNOWN_TYPE };
}

function typeToState(type: Type | undefined, symbol?: NuXmvSymbol): PathState {
    if (!type) {
        return { symbol, semantic: UNKNOWN_TYPE };
    }
    return { symbol, astType: type, semantic: inferDeclaredType(type) };
}

// ---------------------------------------------------------------------------
// Contextual enumeration literals (used to pick the most relevant declaration)
// ---------------------------------------------------------------------------

function collectExpectedEnumDeclarations(path: VariablePath, seenDefines: Set<string>): EnumType[] {
    const declarations: EnumType[] = [];
    const reference = AstUtils.getContainerOfType(path, isReferenceExpression);
    if (!reference) {
        return declarations;
    }

    const binary = AstUtils.getContainerOfType(reference, isBinaryExpression);
    if (binary && (binary.operator === '=' || binary.operator === '!=')) {
        const opposite = expressionOnOtherSide(binary, reference);
        const oppositeEnum = opposite ? inferNonContextualEnumDeclaration(opposite, seenDefines) : undefined;
        if (oppositeEnum) {
            declarations.push(oppositeEnum);
        }
    }

    const assignment = AstUtils.getContainerOfType(reference, isAssignmentLikeContainer);
    const valueExpression = assignment ? assignmentValueExpression(assignment) : undefined;
    if (assignment && valueExpression && isAssignmentValueContext(reference, valueExpression)) {
        const symbol = resolveSymbol(assignment.var);
        const enumType = isVarBody(symbol) ? enumTypeOf(symbol.type) : undefined;
        if (enumType) {
            declarations.push(enumType);
        }
    }

    return declarations;
}

function inferNonContextualEnumDeclaration(expression: unknown, seenDefines: Set<string>): EnumType | undefined {
    if (isGroupedExpression(expression) || isNextCallExpression(expression)) {
        return inferNonContextualEnumDeclaration(expression.expression, seenDefines);
    }
    if (isReferenceExpression(expression)) {
        const symbol = resolvePathSymbol(expression.path);
        if (isVarBody(symbol)) {
            return enumTypeOf(symbol.type);
        }
        if (isEnumValue(symbol)) {
            return symbol.$container;
        }
        if (isDefineBody(symbol) && !seenDefines.has(symbol.name)) {
            const nextSeen = new Set(seenDefines);
            nextSeen.add(symbol.name);
            return inferNonContextualEnumDeclaration(symbol.assignment, nextSeen);
        }
    }
    return undefined;
}

function expressionOnOtherSide(binary: BinaryExpression, reference: ReferenceExpression): Expression | undefined {
    if (isDescendantOf(reference, binary.left)) {
        return binary.right;
    }
    if (isDescendantOf(reference, binary.right)) {
        return binary.left;
    }
    return undefined;
}

function assignmentValueExpression(assignment: InitBody | NextBody | VarBodyAssign): Expression {
    if (isInitBody(assignment)) {
        return assignment.initial;
    }
    if (isNextBody(assignment)) {
        return assignment.next;
    }
    return assignment.assignment;
}

function isAssignmentValueContext(reference: ReferenceExpression, valueExpression: Expression): boolean {
    if (!isDescendantOf(reference, valueExpression)) {
        return false;
    }
    let current: unknown = reference;
    while (typeof current === 'object' && current !== null && current !== valueExpression) {
        const parent = (current as { $container?: unknown }).$container;
        if (isGroupedExpression(parent) || isNextCallExpression(parent)) {
            if (parent.expression !== current) {
                return false;
            }
            current = parent;
            continue;
        }
        if (isTernaryExpression(parent)) {
            if (parent.condition === current) {
                return false;
            }
            current = parent;
            continue;
        }
        if (isSetExpression(parent)) {
            current = parent;
            continue;
        }
        if (isCaseBranch(parent)) {
            if (isDescendantOf(current, parent.condition) || !isDescendantOf(current, parent.value)) {
                return false;
            }
            current = parent.$container;
            continue;
        }
        return false;
    }
    return current === valueExpression;
}

function isAssignmentLikeContainer(node: object): node is InitBody | NextBody | VarBodyAssign {
    return isInitBody(node) || isNextBody(node) || isVarBodyAssign(node);
}

function isDescendantOf(node: object, ancestor: object): boolean {
    let current: unknown = node;
    while (typeof current === 'object' && current !== null) {
        if (current === ancestor) {
            return true;
        }
        current = (current as { $container?: unknown }).$container;
    }
    return false;
}
