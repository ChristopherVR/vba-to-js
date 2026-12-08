import { LIBRARY_FUNCTIONS } from 'vba-interpreter/semantic';

const PROCEDURES = new Set(LIBRARY_FUNCTIONS.map(({ name }) => name.toLowerCase()));

/** Whether a name identifies a callable member in the VBA standard library. */
export const isLibraryProcedure = (name: string): boolean => PROCEDURES.has(name.toLowerCase());
