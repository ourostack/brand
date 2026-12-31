# brand

The canonical art of the [ourostack](https://github.com/ourostack) organization: every scene, header, mark, icon and social card, with the prompts, sources and tools that made them.

Everything is under [`brand/`](brand/). It is about 700 MB, so take only the part you need:

```sh
git clone --filter=blob:none --sparse https://github.com/ourostack/brand.git
cd brand && git sparse-checkout add brand/tools
```

The art is still moving here from [ourostack/.github](https://github.com/ourostack/.github) ([ourostack/.github#726](https://github.com/ourostack/.github/issues/726)). Until this paragraph is gone, change art there, and link a picture there: `https://raw.githubusercontent.com/ourostack/.github/main/brand/<path>`.

The shared tools, rules and workflows are in [ourostack/.github](https://github.com/ourostack/.github).
