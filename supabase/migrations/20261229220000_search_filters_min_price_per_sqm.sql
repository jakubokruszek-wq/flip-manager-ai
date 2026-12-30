alter table public.search_filters add column min_price_per_sqm numeric
  constraint search_filters_min_sqm_nonnegative check (min_price_per_sqm >= 0)
  constraint search_filters_sqm_range check (min_price_per_sqm <= max_price_per_sqm);
notify pgrst, 'reload schema';