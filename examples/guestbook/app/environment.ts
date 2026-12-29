export function requireEnv(props: { readonly name: string }): string {
  const value = process.env[props.name];
  if (value == null || value === "") throw new Error(`${props.name} must be set.`);
  return value;
}
