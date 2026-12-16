/** Split a SQL script on semicolons that are outside dollar-quoted bodies. */
export function splitSql(script: string): string[] {
  const parts: string[] = [];
  let current = "";
  let i = 0;
  let dollarTag: string | null = null;

  while (i < script.length) {
    if (!dollarTag && script.startsWith("--", i)) {
      const end = script.indexOf("\n", i);
      i = end === -1 ? script.length : end + 1;
      continue;
    }
    if (script[i] === "$") {
      const match = /^\$[A-Za-z0-9_]*\$/.exec(script.slice(i));
      if (match) {
        if (!dollarTag) dollarTag = match[0];
        else if (dollarTag === match[0]) dollarTag = null;
        current += match[0];
        i += match[0].length;
        continue;
      }
    }
    if (!dollarTag && script[i] === ";") {
      const statement = current.trim();
      if (statement) parts.push(statement);
      current = "";
      i += 1;
      continue;
    }
    current += script[i];
    i += 1;
  }

  const tail = current.trim();
  if (tail) parts.push(tail);
  return parts;
}
