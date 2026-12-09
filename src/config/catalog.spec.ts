import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, afterEach } from 'vitest'
import { startFakeProvider, failure, type Behavior, type FakeProvider } from '../testing/fake-provider'
import { lookUp, marketPrice, ModelCatalog } from './catalog'

const model = (context: number, efforts?: string[]) => ({
  limit: { context, output: 100 },
  ...(efforts && { reasoning_options: [{ type: 'effort', values: efforts }] }),
})
const catalog = {
  openai: { name: 'OpenAI', models: { big: model(400_000, ['low', 'high']) } },
  nvidia: { name: 'Nvidia', api: 'https://integrate.api.nvidia.com/v1', models: { 'acme/small': model(64_000) } },
  one: { models: { 'acme/small': model(128_000), big: model(8_000) } },
  two: { models: { small: model(128_000) } },
}

describe('lookUp', () => {
  it("prefers the provider's own listing, found by its address", () => {
    const found = lookUp(catalog, { type: 'openai', baseUrl: 'https://integrate.api.nvidia.com/v1' }, 'acme/small')
    expect(found).toMatchObject({ contextWindow: 64_000, source: 'Nvidia', exact: true })
  })

  it("asks the model's maker for a proxy, and says so", () => {
    const found = lookUp(catalog, { type: 'openai', baseUrl: 'https://proxy.example/v1' }, 'big')
    expect(found).toMatchObject({ contextWindow: 400_000, efforts: ['low', 'high'], exact: false })
  })

  it('otherwise takes what most listings say', () => {
    const found = lookUp(catalog, { type: 'openai', baseUrl: 'https://proxy.example/v1' }, 'acme/small')
    expect(found).toMatchObject({ contextWindow: 128_000, exact: false })
    expect(lookUp(catalog, { type: 'openai' }, 'nobody-has-this')).toBeNull()
  })
})

describe('marketPrice', () => {
  const at = (input: number) => ({ cost: { input, output: input * 5 } })
  const listings = {
    nvidia: { models: { 'z-ai/glm': at(0), 'nvidia/own': at(0) } },
    zhipuai: { name: 'Zhipu', models: { glm: at(1) } },
    cheap: { models: { 'z-ai/glm': at(9), 'nvidia/own': at(3) } },
    other: { models: { own: at(2) } },
    more: { models: { own: at(2) } },
  }

  it("takes the maker's price over a free listing", () => {
    expect(marketPrice(listings, 'z-ai/glm')).toMatchObject({ price: { input: 1, output: 5 }, source: 'Zhipu' })
  })

  it('otherwise takes what most paid hosts ask', () => {
    expect(marketPrice(listings, 'nvidia/own')?.price.input).toBe(2)
    expect(marketPrice(listings, 'unheard-of')).toBeNull()
  })
})

describe('ModelCatalog', () => {
  const dirs: string[] = []
  const fakes: FakeProvider[] = []
  afterEach(async () => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
    await Promise.all(fakes.splice(0).map((f) => f.close()))
  })

  async function setUp(answer: () => Behavior) {
    const fake = await startFakeProvider(answer)
    fakes.push(fake)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))
    dirs.push(dir)
    return { fake, file: path.join(dir, 'catalog.json') }
  }
  const yesterday = (file: string) => {
    const then = new Date(Date.now() - 25 * 3_600_000)
    fs.utimesSync(file, then, then)
  }

  it('downloads once a day, keeping the copy across restarts', async () => {
    const { fake, file } = await setUp(() => ({ kind: 'json', body: catalog }))
    await new ModelCatalog(fake.url, file).read()
    expect(await new ModelCatalog(fake.url, file).read()).toEqual(catalog)
    expect(fake.seen).toHaveLength(1)

    yesterday(file)
    await new ModelCatalog(fake.url, file).read()
    expect(fake.seen).toHaveLength(2)
  })

  it('uses the old copy while downloading fails, without retrying every time', async () => {
    const { fake, file } = await setUp(() => failure(500))
    fs.writeFileSync(file, JSON.stringify(catalog))
    yesterday(file)
    const cached = new ModelCatalog(fake.url, file)
    expect(await cached.read()).toEqual(catalog)
    expect(await cached.read()).toEqual(catalog)
    expect(fake.seen).toHaveLength(1)
  })

  it('says so when there is no copy at all', async () => {
    const { fake, file } = await setUp(() => failure(500))
    await expect(new ModelCatalog(fake.url, file).read()).rejects.toThrow('Could not read the model catalog')
  })
})
