# Situation place framing data

`situationPlaceExtents.json` is a small, offline projection for an operator choosing a map focus. These rectangles are **not legal borders**, administrative polygons, or evidence of an incident. The selected area includes other places and water. Natural Earth represents de facto boundaries by default; its treatment of disputed areas is a cartographic choice, not a legal determination.

Country and territory names come from the existing GeoNames `countries.json`. The 249 current ISO 3166-1 alpha-2 entries represented in the Natural Earth country labels and geometry are retained. The existing catalogue's former AN and CS codes are omitted. XK is a user-assigned code, not ISO 3166-1, and is also omitted. Its omission is a coverage limitation; it does not express a political position. A separate selector must not silently invent an ISO code for it.

Country extents are calculated from [Natural Earth 5.1.2, 1:10m admin-0 countries and map units](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/10m_cultural). Match `ISO_A2_EH` to the existing label/name tables; when country rows repeat, prefer the row whose `GEOUNIT` equals `ADMIN`, then fill missing codes from map units. The regional rows are from [Natural Earth 5.1.2, 1:50m admin-1 states and provinces](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/50m_cultural); that layer has **294 selected regions**, not comprehensive worldwide administrative coverage. Regions are named using `name_en` where present, otherwise `name` and the source's `iso_a2` country code. Natural Earth vector data is [public domain](https://www.naturalearthdata.com/about/terms-of-use/).

For each source polygon, use its minimum north/south coordinates and its shortest enclosing arc of longitudes; round the rectangle outward to 0.001°. A rectangle whose west edge is greater than its east edge crosses the date line. Very nearly global areas use all longitudes. Camera focus is the rectangle's angular centre; range is a bounded approximate framing distance, not a promise that a specific viewport fits every edge. A country may encompass distant islands. The extent is specific to this dataset and scale.

GeoNames cities reuse the existing `cityResolver` index and its [documented CC BY 4.0 source](./PROVENANCE.md). GeoNames supplies representative points, not city boundary extents: their map area is a deliberately approximate 25 km half-width in latitude and longitude around the point, with date-line/pole handling. Both region and city results use the source's country code; no publisher, IP address or article text is used to infer this operator-selected focus. The index is shared and released after its users are idle.

Inputs (SHA-256):

- `ne_10m_admin_0_countries.shp`: `7ce119ef6342e43cff7c0c3004e0911ab7ec1988a14734372031d2012180e7bc`
- `ne_10m_admin_0_countries.dbf`: `c5dbd3dd5fd7e2ef49051fc88562c03819e8ea63a382642df6eadd1243bf4b49`
- `ne_10m_admin_0_map_units.shp`: `e62f2508578b812aeca46cd3d2f208e0a6ff141fb0d4048c0d984839f7917bcc`
- `ne_10m_admin_0_map_units.dbf`: `0e0c5817fbf299fe9f65ba5f1e5abe66b5a84d6d16bda5b7fafba3861f2e5b20`
- `ne_50m_admin_1_states_provinces.shp`: `dc1d56a45f74720056cb8eb9014518a29e5504b02f1a4c353e074fae125e8036`
- `ne_50m_admin_1_states_provinces.dbf`: `1e0fc3231509e2506f26d622dbbadc0f36d0ccbf97862941ac9e98cb9c604223`

## Optional reporting search terms

`situationCountryCities.json` is an offline projection of the existing `cities.json` (SHA-256 `98eb411ec66f95c75af2b3ac4358f99fc1ebecbb69b291287cbbc231f430b8ad`). For each of 236 ISO-coded countries or territories with an eligible row, it selects the highest population recorded in that GeoNames snapshot whose point falls in that country's framing rectangle, with a positive recorded population and a primary name of 4–40 characters. It stores one name per country, **not a second city index**. Source populations may be stale, and this is neither an assertion of capital status nor a guarantee of the present-day largest city. Countries without an eligible source row simply have no suggested city.

The small hand-reviewed set of citizen terms in `situationPlaces.ts` is drawn from the UK FCDO [Geographical Names Index, country names, updated 15 September 2026](https://www.gov.uk/csv-preview/6a5e0ceb9e2827ee5f6d08ca/FCDO_Geographical_Names_Index_July2026.csv). Terms are suggestions for operator-initiated whole-word retrieval, never proof of an event's location or a person's citizenship. Their coverage is deliberately incomplete. The country title, one citizen term, one city and one non-short alias are capped at four suggestions; acronyms shorter than four characters are omitted to avoid ordinary-word collisions such as `US`/`us`. City and region selections suggest only their own names and aliases.
