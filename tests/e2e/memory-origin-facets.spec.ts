import {test,expect} from '@playwright/test';
test('canonical origin endpoint serves current read-worker facets and rejects malformed cursors',async({request})=>{
 const response=await request.get('/api/world-memory/library/origins?counts=1');expect(response.status()).toBe(200);
 const page=await response.json();expect(Array.isArray(page.origins)).toBe(true);expect(page.origins.length).toBeLessThanOrEqual(60);
 for(const origin of page.origins){expect(Number.isSafeInteger(page.counts[origin])).toBe(true);expect(page.counts[origin]).toBeGreaterThan(0);}
 expect(page.next===null||typeof page.next==='string').toBe(true);
 const compatibility=await request.get('/api/world-memory/library/origins');expect(compatibility.status()).toBe(200);expect((await compatibility.json()).origins).toEqual(page.origins);
 expect((await request.get('/api/world-memory/library/origins?after=a&after=b')).status()).toBe(400);
});
