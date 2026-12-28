export function render(template, data) {
  return template.replace(/{{(\w+)}}/g, (_, name) => data[name])
}
