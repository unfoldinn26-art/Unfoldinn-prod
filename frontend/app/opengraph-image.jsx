import { ImageResponse } from 'next/og';

export const alt = 'Unfoldinn | Young Minds. New Perspectives. Wider Possibilities.';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

export default async function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          height: '100%',
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#FAF8FF',
          backgroundImage: 'linear-gradient(153deg, #EEE6FF 0%, #FAF8FF 58%, #FCE7D6 100%)',
          padding: '48px 56px',
          fontFamily: 'serif',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: '20px',
            border: '1px solid rgba(41, 37, 58, 0.14)',
            borderRadius: '20px',
            pointerEvents: 'none',
          }}
        />
        <div
          style={{
            position: 'absolute',
            inset: '26px',
            border: '1px solid rgba(217, 119, 36, 0.24)',
            borderRadius: '14px',
            pointerEvents: 'none',
          }}
        />

        {/* Top bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <svg width="44" height="44" viewBox="0 0 44 44" fill="none">
              <circle
                cx="22"
                cy="22"
                r="18"
                stroke="#29253A"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="95 20"
              />
              <circle cx="34" cy="14" r="3.5" fill="#D97724" />
            </svg>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span
                style={{
                  fontSize: '32px',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                  color: '#29253A',
                  lineHeight: 1,
                  fontFamily: 'serif',
                }}
              >
                Unfoldinn
              </span>
              <span
                style={{
                  fontSize: '11px',
                  letterSpacing: '0.14em',
                  color: '#765C9C',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  marginTop: '5px',
                  fontFamily: 'sans-serif',
                }}
              >
                Young Minds • New Perspectives • Wider Possibilities
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              padding: '8px 18px',
              borderRadius: '999px',
              backgroundColor: '#FFFFFF',
              border: '1px solid rgba(217, 119, 36, 0.35)',
              color: '#B45309',
              fontSize: '12px',
              fontWeight: 700,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              fontFamily: 'sans-serif',
            }}
          >
            Jaipur, India • Ages 16 to 25
          </div>
        </div>

        {/* Center */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            maxWidth: '1060px',
            gap: '16px',
            marginTop: '12px',
            marginBottom: '12px',
          }}
        >
          <span
            style={{
              fontSize: '13px',
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: '#D97724',
              fontWeight: 700,
              fontFamily: 'sans-serif',
            }}
          >
            Human-Led Youth Mentorship
          </span>

          <h1
            style={{
              fontSize: '52px',
              fontWeight: 400,
              lineHeight: 1.15,
              color: '#29253A',
              letterSpacing: '-0.02em',
              margin: 0,
              fontFamily: 'serif',
            }}
          >
            Somewhere between ‘I don’t know’ and ‘What comes next?’{' '}
            <span style={{ color: '#D97724', fontStyle: 'italic' }}>
              there is a conversation.
            </span>
          </h1>

          <p
            style={{
              fontSize: '20px',
              lineHeight: 1.45,
              color: '#4C465D',
              margin: 0,
              maxWidth: '960px',
              fontFamily: 'sans-serif',
            }}
          >
            A space for young people to talk openly, understand themselves better,
            explore possibilities, and find their own way forward.
          </p>
        </div>

        {/* Bottom bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
            borderTop: '1px solid rgba(41, 37, 58, 0.14)',
            paddingTop: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '60px',
                height: '60px',
                borderRadius: '50%',
                backgroundColor: '#29253A',
                border: '2px solid #D97724',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FAF8FF',
                fontWeight: 700,
                fontSize: '20px',
                fontFamily: 'sans-serif',
              }}
            >
              DS
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span
                style={{
                  fontSize: '20px',
                  fontWeight: 700,
                  color: '#29253A',
                  fontFamily: 'serif',
                }}
              >
                Deepak Sogani
              </span>
              <span
                style={{
                  fontSize: '13px',
                  color: '#4C465D',
                  fontFamily: 'sans-serif',
                }}
              >
                Founder & Lead Mentor • Former Head of Student Affairs, JKLU • 35+ Yrs
              </span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              padding: '10px 22px',
              borderRadius: '999px',
              backgroundColor: '#FFFFFF',
              border: '1px solid rgba(41, 37, 58, 0.14)',
              boxShadow: '0 2px 6px rgba(41, 37, 58, 0.05)',
            }}
          >
            {['Clarity', 'Confidence', 'Exposure', 'Action', 'Ownership'].map(
              (pillar, index) => (
                <div
                  key={pillar}
                  style={{ display: 'flex', alignItems: 'center', gap: '10px' }}
                >
                  <span
                    style={{
                      fontSize: '13px',
                      fontWeight: 600,
                      color: '#29253A',
                      fontFamily: 'sans-serif',
                    }}
                  >
                    {pillar}
                  </span>
                  {index < 4 && (
                    <span style={{ color: '#D97724', fontSize: '10px' }}>•</span>
                  )}
                </div>
              )
            )}
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
