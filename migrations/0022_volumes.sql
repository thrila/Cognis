-- What traded in each stored bar (SPEC.md "Wider strategy language"), beside the page and in its
-- order: see encodeVolumes in src/core/candle-codec.ts. Pages stored before this have NULL, which
-- says nobody asked yet. Each is asked for once; its prices are never written again (MN-ST-1).
ALTER TABLE candle_pages ADD COLUMN volumes TEXT;
CREATE INDEX candle_pages_unmeasured ON candle_pages (last) WHERE volumes IS NULL;
