// The last line of every posted clip says who posted it. "Remove clip" reads it again, so nothing has to be remembered.

export const signature = (personId: string): string => `-# Clip by <@${personId}>`

export const signedBy = (message: string): string | null => /(?:^|\n)-# Clip by <@(\d+)>$/.exec(message)?.[1] ?? null
