const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (text) => text.replace(/[&<>"']/g, (c) => ENTITIES[c])

export function render(template, data) {
  return template.replace(/{{\s*([\w.]+)\s*}}/g, (_, name) => {
    let value = data
    for (const key of name.split('.')) value = value?.[key]
    return value == null ? '' : escape(String(value))
  })
}
