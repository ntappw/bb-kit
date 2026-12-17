export function shouldOpen(expanded: string | null, disabled: boolean, occupied: boolean, hidden: boolean) {
  return expanded === 'false' && !disabled && !occupied && !hidden;
}
