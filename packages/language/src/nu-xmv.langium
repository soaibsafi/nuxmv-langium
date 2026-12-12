grammar NuXmv

interface Expression {}

// ASCII whitespace only: nuXmv rejects e.g. non-breaking spaces as illegal characters.
hidden terminal WS: /[ \t\r\n\f]+/;
// Multi-line comments /-- ... --/ (manual chapter 2).
hidden terminal ML_COMMENT: /\/--[\s\S]*?--\//;
hidden terminal SL_COMMENT: /--[^\n\r]*/;

// Word constants: 0[u|s]<base>[width]_<value>, digits may be separated by '_' (manual 2.2.2).
terminal WORD: /0[us]?[bBoOdDhH]\d*_[A-Fa-f0-9][A-Fa-f0-9_]*/;
// Real constants: 1.5, 1.5e-3, 15e2, f'1/3 (manual 2.2.2 / appendix).
terminal REAL: /[0-9]+\.[0-9]+(?:[eE][+-]?[0-9]+)?|[0-9]+[eE][+-]?[0-9]+|[fF]'[0-9]+\/[0-9]+/;
terminal ID: /[A-Za-z_][A-Za-z0-9_$#-]*/;
terminal INT returns number: /[0-9]+/;

// Identifiers. Built-in function names and the timed-model type names are "soft" keywords:
// they are only special where the grammar expects them (e.g. `min(` or `x : clock`), so
// existing NuSMV models may keep using them as ordinary identifiers.
Name returns string:
    ID | 'clock' | 'Clock' |
    'abs' | 'max' | 'min' | 'sin' | 'cos' | 'exp' | 'tan' | 'ln' | 'pow' | 'asin' | 'acos' | 'atan' | 'sqrt' | 'floor' |
    'extend' | 'resize' | 'sizeof' | 'swconst' | 'uwconst' | 'count' |
    'READ' | 'WRITE' | 'CONSTARRAY' | 'typeof' | 'time_until' | 'time_since';

entry NuXmvModel:
    timeDomain=TimeDomain?
    modules+=Module*;

// @TIME_DOMAIN continuous | none, enables timed transition systems (manual 2.4.1).
TimeDomain:
    '@TIME_DOMAIN' domain=ID;

Module:
    'MODULE' name=Name ('(' params+=FormalParameter (',' params+=FormalParameter)* ')')?
    elements+=ModuleElement*;

FormalParameter:
    name=Name;

ModuleElement:
    VariableDeclaration | IVariableDeclaration | FrozenVariableDeclaration | FunctionSection |
    DefineDeclaration | ConstantsDeclaration | AssignConstraint | TransConstraint |
    InitConstraint | InvarConstraint | UrgentConstraint | FairnessExpression | JusticeExpression |
    CompassionExpression | CtlSpecification | PslSpecification |
    InvarSpecification | LtlSpecification | IsaDeclaration | ComputeSpecification |
    ParSynthDeclaration | PredDeclaration | MirrorDeclaration;

VariableDeclaration:
    'VAR' vars+=VarBody*;

IVariableDeclaration:
    'IVAR' vars+=VarBody*;

FrozenVariableDeclaration:
    'FROZENVAR' vars+=VarBody*;

VarBody:
    name=Name ':' type=Type semicolon?=';'?;

// Uninterpreted functions (manual 2.3.5): FUN f : real * real -> integer;
FunctionSection:
    'FUN' functions+=FunctionDeclaration+;

FunctionDeclaration:
    name=ID ':' argumentTypes+=Type ('*' argumentTypes+=Type)* '->' returnType=Type semicolon?=';'?;

DefineDeclaration:
    'DEFINE' defineBodies+=DefineBody*;

// DEFINE d := …;  and element-wise array DEFINEs  d[0] := …; (complex_identifier, appendix A)
DefineBody:
    name=Name indices+=DefineIndex* ':=' (assignment=Expression | arrayValue=ArrayLiteral) semicolon?=';'?;

DefineIndex:
    '[' index=Expression ']';

// Array DEFINE (manual 2.3.3): DEFINE d := [[1, 2], [3, 4]];
ArrayLiteral:
    '[' elements+=ArrayElement (',' elements+=ArrayElement)* ']';

ArrayElement:
    ArrayLiteral | Expression;

ConstantsDeclaration:
    'CONSTANTS' constants+=ConstantSymbol (',' constants+=ConstantSymbol)* semicolon?=';'?;

ConstantSymbol:
    name=Name;

AssignConstraint:
    'ASSIGN' bodies+=AssignBody*;

AssignBody:
    VarBodyAssign | InitBody | NextBody;

VarBodyAssign:
    var=VariablePath ':=' assignment=Expression semicolon?=';'?;

InitBody:
    'init' '(' var=VariablePath ')' ':=' initial=Expression semicolon?=';'?;

NextBody:
    'next' '(' var=VariablePath ')' ':=' next=Expression semicolon?=';'?;

TransConstraint:
    'TRANS' expression=Expression semicolon?=';'?;

InitConstraint:
    'INIT' expression=Expression semicolon?=';'?;

InvarConstraint:
    'INVAR' expression=Expression semicolon?=';'?;

// Timed models only (manual 2.4.4).
UrgentConstraint:
    'URGENT' expression=Expression semicolon?=';'?;

FairnessExpression:
    'FAIRNESS' expression=Expression semicolon?=';'?;

JusticeExpression:
    'JUSTICE' expression=Expression semicolon?=';'?;

CompassionExpression:
    'COMPASSION' '(' first=Expression ',' second=Expression ')' semicolon?=';'?;

CtlSpecification:
    kind=('CTLSPEC' | 'SPEC') (nameKeyword?='NAME' name=Name ':=')? expression=Expression semicolon?=';'?;

PslSpecification:
    'PSLSPEC' (nameKeyword?='NAME' name=Name ':=')? expression=Expression semicolon?=';'?;

InvarSpecification:
    'INVARSPEC' (nameKeyword?='NAME' name=Name ':=')? expression=Expression semicolon?=';'?;

IsaDeclaration:
    'ISA' id=ID;

LtlSpecification:
    'LTLSPEC' (nameKeyword?='NAME' name=Name ':=')? expression=Expression semicolon?=';'?;

ComputeSpecification:
    'COMPUTE' (nameKeyword?='NAME' name=Name ':=')?
    minMax=('MIN' | 'MAX') '[' first=Expression ',' second=Expression ']' semicolon?=';'?;

// Parameter synthesis (manual 2.5.5): PARSYNTH ps := { p1, p2 | [VALID|SAT] ltl_expr [, options] };
ParSynthDeclaration:
    'PARSYNTH' name=Name ':=' '{' parameters+=Name (',' parameters+=Name)* '|'
    mode=('VALID' | 'SAT')? expression=Expression (',' options+=SynthOption)* '}' semicolon?=';'?;

SynthOption:
    kind=('MIN' | 'MAX') '(' expression=Expression ')' | kind=('MONOPOS' | 'MONONEG');

// Predicates for abstraction-based techniques (manual 2.3.18).
PredDeclaration:
    'PRED' ('<' name=Name '>' ':=')? expression=Expression semicolon?=';'?;

MirrorDeclaration:
    'MIRROR' var=VariablePath semicolon?=';'?;

// Integer range used by bounded CTL operators, e.g. EBF 0..3 p.
RangeExpression:
    lower=NUMBER '..' upper=NUMBER;

// Bound of a bounded LTL operator, e.g. G [0, 5] p or F [2, +oo) p (manual 2.5.3).
LtlBound:
    '[' lower=Expression ',' (upper=Expression ']' | infinite?='+oo' ')');

Type:
    BooleanType | IntegerType | RealType | ClockType | WordType | UnsignedWordType | SignedWordType |
    EnumType | IntervalType | ArrayType | WordArrayType | IntArrayType | AsyncProcessType | SyncProcessType;

BooleanType:
    {infer BooleanType} 'boolean';

IntegerType:
    {infer IntegerType} ('integer' | 'Integer');

RealType:
    {infer RealType} ('real' | 'Real');

// Timed models only (manual 2.4.2).
ClockType:
    {infer ClockType} ('clock' | 'Clock');

WordType:
    'word' '[' width=NUMBER ']';

UnsignedWordType:
    'unsigned' 'word' '[' width=NUMBER ']';

SignedWordType:
    'signed' 'word' '[' width=NUMBER ']';

EnumType:
    '{' values+=EnumTypeValue (',' values+=EnumTypeValue)* '}';

EnumTypeValue:
    EnumValue | IntegerEnumValue | BooleanEnumValue;

EnumValue:
    name=Name;

IntegerEnumValue:
    value=NUMBER;

BooleanEnumValue:
    value=('TRUE' | 'FALSE');

IntervalType:
    lower=TypeBound '..' upper=TypeBound;

ArrayType:
    'array' lower=TypeBound '..' upper=TypeBound 'of' type=Type;

// Range bounds in types are constant arithmetic (basic_expr .. basic_expr, manual 2.3.1);
// `..` is not an operator here, so 0..N*2 is 0..(N*2).
TypeBound returns Expression:
    TypeBoundTerm ({infer BinaryExpression.left=current} operator=('+' | '-') right=TypeBoundTerm)*;

TypeBoundTerm returns Expression:
    TypeBoundFactor ({infer BinaryExpression.left=current} operator=('*' | '/' | 'mod') right=TypeBoundFactor)*;

TypeBoundFactor returns Expression:
    {infer UnaryExpression} operator='-' operand=TypeBoundFactor | GroupedExpression | ReferenceExpression | LiteralExpression;

// Bounded array indexed by words: array word[4] of real (manual 2.1.8).
WordArrayType:
    'array' 'word' '[' width=NUMBER ']' 'of' type=Type;

// Unbounded array indexed by integers: array integer of boolean (manual 2.1.9).
IntArrayType:
    'array' ('integer' | 'Integer') 'of' type=Type;

AsyncProcessType:
    'process' module=[Module:ID] ('(' (params+=Expression (',' params+=Expression)*)? ')')?;

SyncProcessType:
    module=[Module:ID] ('(' (params+=Expression (',' params+=Expression)*)? ')')?;

// Expressions. Precedence from low to high follows the manual (2.2.3):

Expression returns Expression:
    ImpliesExpression;

ImpliesExpression returns Expression:
    IffExpression ({infer BinaryExpression.left=current} operator='->' right=ImpliesExpression)?;

IffExpression returns Expression:
    TernaryLevel ({infer BinaryExpression.left=current} operator='<->' right=TernaryLevel)*;

TernaryLevel returns Expression:
    OrExpression ({infer TernaryExpression.condition=current} '?' whenTrue=TernaryLevel ':' whenFalse=TernaryLevel)?;

OrExpression returns Expression:
    AndExpression ({infer BinaryExpression.left=current} operator=('|' | 'xor' | 'xnor') right=AndExpression)*;

AndExpression returns Expression:
    TemporalBinaryExpression ({infer BinaryExpression.left=current} operator='&' right=TemporalBinaryExpression)*;

TemporalBinaryExpression returns Expression:
    ComparisonExpression (
        {infer BinaryExpression.left=current} operator=('U' | 'V' | 'S' | 'T') bound=LtlBound? right=ComparisonExpression
      | {infer BoundedUntilExpression.left=current} 'BU' range=RangeExpression right=ComparisonExpression
    )*;

ComparisonExpression returns Expression:
    AtExpression ({infer BinaryExpression.left=current} operator=('=' | '!=' | '<' | '>' | '<=' | '>=') right=AtExpression)*;

// expr @F p: the value expr has the next time p holds; @O: the last time p held.
AtExpression returns Expression:
    InExpression ({infer AtExpression.left=current} operator=('@F' | '@O' | 'at_next' | 'at_last') right=InExpression)*;

InExpression returns Expression:
    UnionExpression ({infer BinaryExpression.left=current} operator='in' right=UnionExpression)*;

UnionExpression returns Expression:
    ShiftExpression ({infer BinaryExpression.left=current} operator='union' right=ShiftExpression)*;

ShiftExpression returns Expression:
    AdditiveExpression ({infer BinaryExpression.left=current} operator=('>>' | '<<') right=AdditiveExpression)*;

AdditiveExpression returns Expression:
    MultiplicativeExpression ({infer BinaryExpression.left=current} operator=('+' | '-') right=MultiplicativeExpression)*;

MultiplicativeExpression returns Expression:
    ConcatExpression ({infer BinaryExpression.left=current} operator=('*' | '/' | 'mod') right=ConcatExpression)*;

ConcatExpression returns Expression:
    RangeLevel ({infer BinaryExpression.left=current} operator='::' right=RangeLevel)*;

RangeLevel returns Expression:
    PrefixExpression ({infer IntervalLiteral.lower=current} '..' upper=PrefixExpression)?;

PrefixExpression returns Expression:
    {infer UnaryExpression} operator=('!' | '-' | '+') operand=PrefixExpression
  | {infer UnaryExpression} operator=('G' | 'F' | 'H' | 'O') bound=LtlBound? operand=ComparisonExpression
  | {infer UnaryExpression} operator=('EG' | 'EX' | 'EF' | 'AG' | 'AX' | 'AF' | 'X' | 'Y' | 'Z') operand=ComparisonExpression
  | {infer BoundedTemporalExpression} operator=('EBF' | 'ABF' | 'EBG' | 'ABG') range=RangeExpression operand=ComparisonExpression
  | PrimaryExpression;

PrimaryExpression:
    GroupedExpression | NextCallExpression | CaseExpression | SetExpression |
    WordLiteral | UntilCtlExpression | FunctionCallExpression | ConversionExpression |
    ConstArrayExpression | UserFunctionCall | ReferenceExpression | LiteralExpression;

GroupedExpression:
    '(' expression=Expression ')';

NextCallExpression:
    'next' '(' expression=Expression ')';

CaseExpression:
    'case' branches+=CaseBranch+ 'esac';

CaseBranch:
    condition=Expression ':' value=Expression ';';

SetExpression:
    '{' elements+=Expression (',' elements+=Expression)* '}';

WordLiteral:
    value=WORD;

// E [ p U q ], A [ p U q ], E [ p BU 0..3 q ], A [ p BU 0..3 q ]
UntilCtlExpression:
    quantifier=('E' | 'A') '[' expression=Expression ']';

// Built-in functions (manual 2.2.3 and 2.2.5).
FunctionCallExpression:
    function=BuiltinFunction '(' (args+=Expression (',' args+=Expression)*)? ')';

BuiltinFunction returns string:
    'word1' | 'bool' | 'toint' |
    'abs' | 'max' | 'min' | 'sin' | 'cos' | 'exp' | 'tan' | 'ln' | 'pow' | 'asin' | 'acos' | 'atan' | 'sqrt' | 'floor' |
    'extend' | 'resize' | 'sizeof' | 'swconst' | 'uwconst' | 'count' |
    'READ' | 'WRITE' | 'time_until' | 'time_since';

// signed(x), unsigned(x), signed word[N](x), unsigned word[N](x)
ConversionExpression:
    kind=('signed' | 'unsigned') ('word' '[' width=NUMBER ']')? '(' argument=Expression ')';

// CONSTARRAY(typeof(a), 0), CONSTARRAY(array word[4] of real, 0.0), CONSTARRAY(array integer of boolean, FALSE)
ConstArrayExpression:
    'CONSTARRAY' '(' (typeOf=TypeOfExpression | arrayType=ConstArrayType) ',' value=Expression ')';

ConstArrayType:
    WordArrayType | IntArrayType;

TypeOfExpression:
    'typeof' '(' variable=VariablePath ')';

// Calls to functions declared with FUN.
UserFunctionCall:
    function=[FunctionDeclaration:ID] '(' args+=Expression (',' args+=Expression)* ')';

ReferenceExpression:
    path=VariablePath;

// Negative numbers are unary minus applied to a positive literal.
LiteralExpression:
    value=('TRUE' | 'FALSE' | 'self' | 'pi') | number=INT | real=REAL;

VariablePath:
    head=Name segments+=PathSegment*;

PathSegment:
    DotSegment | IndexSegment | SliceSegment;

DotSegment:
    '.' symbol=Name;

IndexSegment:
    '[' index=Expression ']';

SliceSegment:
    '[' start=NUMBER ':' end=NUMBER ']';

NUMBER returns string:
    '-'? INT;
