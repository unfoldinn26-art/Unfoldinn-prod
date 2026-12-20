export const metadata = {
  title: 'Student Voices & Stories',
  description:
    'Read real reflections and stories from students, young professionals, and parents who have had conversations at Unfoldinn.',
  alternates: {
    canonical: 'https://www.unfoldinn.com/voices',
  },
  openGraph: {
    title: 'Student Voices & Stories | Unfoldinn',
    description:
      'Real reflections from young minds and parents who paused to talk openly at Unfoldinn.',
    url: 'https://www.unfoldinn.com/voices',
    images: [
      {
        url: 'https://www.unfoldinn.com/opengraph-image',
        width: 1200,
        height: 630,
        alt: 'Student Voices at Unfoldinn',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Student Voices & Stories | Unfoldinn',
    description:
      'Real reflections from young minds and parents who paused to talk openly at Unfoldinn.',
    images: ['https://www.unfoldinn.com/opengraph-image'],
  },
};

export default function VoicesLayout({ children }) {
  return children;
}
