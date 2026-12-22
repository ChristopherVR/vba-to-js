// The comparison flags generated code passes to `$.eq` and the like: bit 0 is Option Compare Text,
// the bits above it the index of what the declared types of the operands say about comparing a
// number with text (the runtime's `ComparisonTyping`).
export const COMPARISON_TYPINGS = [false, true, 'string', 'literal'] as const;
