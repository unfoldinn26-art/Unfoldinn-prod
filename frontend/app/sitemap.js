import { CURATED_ARTICLES } from '../lib/curatedArticles';

export default async function sitemap() {
  const baseUrl = 'https://www.unfoldinn.com';
  const currentDate = new Date().toISOString();

  // Core Static Routes
  const staticRoutes = [
    {
      url: baseUrl,
      lastModified: currentDate,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: `${baseUrl}/for-students`,
      lastModified: currentDate,
      changeFrequency: 'weekly',
      priority: 0.95,
    },
    {
      url: `${baseUrl}/for-parents`,
      lastModified: currentDate,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/for-institutions`,
      lastModified: currentDate,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/how-it-works`,
      lastModified: currentDate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${baseUrl}/voices`,
      lastModified: currentDate,
      changeFrequency: 'weekly',
      priority: 0.85,
    },
    {
      url: `${baseUrl}/book`,
      lastModified: currentDate,
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/opportunities`,
      lastModified: currentDate,
      changeFrequency: 'daily',
      priority: 0.85,
    },
    {
      url: `${baseUrl}/resources`,
      lastModified: currentDate,
      changeFrequency: 'daily',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/about`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/contact`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${baseUrl}/support`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.6,
    },
    {
      url: `${baseUrl}/privacy-policy`,
      lastModified: currentDate,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/terms-and-conditions`,
      lastModified: currentDate,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/refund-policy`,
      lastModified: currentDate,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/privacy-boundaries`,
      lastModified: currentDate,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/made-by-aman`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.5,
    },
  ];

  const seenSlugs = new Set();
  const dynamicResourceRoutes = [];

  // Dynamically include published blog/guide articles if backend is reachable
  try {
    const apiUrl = process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
    const headers = process.env.INTERNAL_API_SECRET
      ? { 'x-unfoldinn-internal-key': process.env.INTERNAL_API_SECRET.trim() }
      : {};
    const res = await fetch(`${apiUrl}/resources`, { headers, next: { revalidate: 3600 } });
    if (res.ok) {
      const data = await res.json();
      const resources = Array.isArray(data)
        ? data
        : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.resources) ? data.resources : []));
      for (const r of resources) {
        if (r?.slug && r.isPublished !== false && !seenSlugs.has(r.slug)) {
          seenSlugs.add(r.slug);
          dynamicResourceRoutes.push({
            url: `${baseUrl}/resources/${r.slug}`,
            lastModified: r.updatedAt || currentDate,
            changeFrequency: 'weekly',
            priority: 0.75,
          });
        }
      }
    }
  } catch (err) {
    // If backend is unreachable during build, fallback gracefully to static + curated routes
  }

  // Merge curated fallback article slugs
  for (const article of CURATED_ARTICLES) {
    if (article?.slug && !seenSlugs.has(article.slug)) {
      seenSlugs.add(article.slug);
      dynamicResourceRoutes.push({
        url: `${baseUrl}/resources/${article.slug}`,
        lastModified: article.updatedAt || article.createdAt || currentDate,
        changeFrequency: 'monthly',
        priority: 0.7,
      });
    }
  }

  return [...staticRoutes, ...dynamicResourceRoutes];
}
