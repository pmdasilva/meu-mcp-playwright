function unescapeName(value) {
  return value.replace(/\\(["'\\])/g, "$1");
}

export function createLocator(page, rawSelector) {
  const selector = rawSelector.trim();
  const roleMatch = selector.match(
    /^role=([a-z][a-z0-9_-]*)(?:\[name=(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)')\])?$/i
  );
  if (roleMatch) {
    const name = roleMatch[2] ?? roleMatch[3];
    return page.getByRole(roleMatch[1], name === undefined
      ? {}
      : { name: unescapeName(name), exact: true });
  }

  const match = selector.match(/^(label|placeholder|text|testid)=(.*)$/s);
  if (match) {
    const value = unescapeName(match[2]);
    switch (match[1]) {
      case "label":
        return page.getByLabel(value);
      case "placeholder":
        return page.getByPlaceholder(value);
      case "text":
        return page.getByText(value);
      case "testid":
        return page.getByTestId(value);
      default:
        break;
    }
  }

  return page.locator(selector);
}
