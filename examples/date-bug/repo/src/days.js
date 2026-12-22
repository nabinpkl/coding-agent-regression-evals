export function daysBetween(from, to) {
  return Math.floor((new Date(to) - new Date(from)) / 86_400_000) + 1;
}
