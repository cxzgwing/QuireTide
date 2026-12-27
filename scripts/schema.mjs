import { light, rules, builtins } from '../ui/themes.js'
import { writeFileSync } from 'node:fs'
const named = (maxLength) => ({
  type: 'string',
  minLength: 1,
  maxLength,
  pattern: '^(?!.*[\\x00-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]).*\\S',
})
const contract = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'QuireTide Theme v1',
  type: 'object',
  additionalProperties: false,
  required: ['version', 'id', 'name', 'base', 'colors'],
  properties: {
    version: { const: 1 },
    id: { type: 'string', pattern: '^[a-z][a-z0-9-]{2,47}$', not: { enum: builtins.map((t) => t.id) } },
    name: named(32),
    author: named(64),
    base: { enum: ['light', 'dark'] },
    colors: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.keys(light).map((k) => [k, { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }]),
      ),
    },
    typography: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(rules).map(([key, r]) => [
          key,
          typeof r[0] === 'string' ? { enum: r } : { type: 'number', minimum: r[0], maximum: r[1] },
        ]),
      ),
    },
  },
}
writeFileSync('docs/folio-theme.schema.json', JSON.stringify(contract, null, 2) + '\n')
