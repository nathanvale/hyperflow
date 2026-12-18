export function bundleFileText(body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${body}</dict></plist>\n`;
}

export function trueProgramPath(): string {
  const found = Bun.which("true");
  if (found === null)
    throw new Error(
      "No true program on PATH, and these tests copy it into each bundle as its executable. Repair: run them on a Mac with /usr/bin on PATH.",
    );
  return found;
}
