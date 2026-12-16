const crypto = require('crypto');
const { prisma } = require('../config/prisma');
const { withId, getDefaultMentorProfileId } = require('../utils/prismaCompat');

const UNAVAILABLE_TEXT = 'Unavailable — not explicitly recorded in session notes.';

function computeParticipantKey(booking) {
  const uid = booking.studentId || booking.userId;
  if (uid) return `uid:${uid}`;
  if (booking.email) return `email:${String(booking.email).trim().toLowerCase()}`;
  const digits = String(booking.phone || '').replace(/[^0-9]/g, '').slice(-10);
  return `phone:${digits || 'unknown'}`;
}

function extractTaggedSection(text, labels) {
  if (!text) return '';
  for (const label of labels) {
    const regex = new RegExp(
      `(?:^|\\n)\\s*(?:#+\\s*|\\*\\*)?${label}(?:\\*\\*)?\\s*[:\\-]\\s*([\\s\\S]*?)(?=\\n\\s*(?:#+\\s*|\\*\\*)?[A-Za-z ]{3,35}(?:\\*\\*)?\\s*[:\\-]|$)`,
      'i'
    );
    const match = text.match(regex);
    if (match && match[1] && match[1].trim()) {
      return match[1].trim();
    }
  }
  return '';
}

/**
 * Deterministic, Zero-Hallucination Structured Summary Builder
 * Never invents student statements, diagnoses, emotions, or commitments.
 * Marks missing information explicitly as unavailable.
 */
function buildDeterministicSummary({
  booking,
  previousBooking,
  rawNotesText,
  sourceType
}) {
  const cleanNotes = String(rawNotesText || '').trim();

  // 2. Goals and concerns explicitly discussed
  const explicitGoals =
    extractTaggedSection(cleanNotes, ['Goals', 'Concerns', 'Goals & Concerns', 'Topic']) ||
    [
      booking.topic ? `Intake Topic: ${booking.topic.trim()}` : '',
      booking.usefulGoal ? `Desired Session Goal: ${booking.usefulGoal.trim()}` : ''
    ]
      .filter(Boolean)
      .join(' | ') ||
    UNAVAILABLE_TEXT;

  // 3. Key topics and perspectives explored
  const keyPerspectives =
    extractTaggedSection(cleanNotes, ['Key Topics', 'Perspectives', 'Discussion', 'Summary']) ||
    (booking.sharedNotes ? booking.sharedNotes.trim() : '') ||
    (cleanNotes ? cleanNotes.slice(0, 800) : UNAVAILABLE_TEXT);

  // 4. Important observations (Factual statements vs. Mentor interpretations)
  const factualFromNotes =
    extractTaggedSection(cleanNotes, ['Facts', 'Factual Statements', 'Student Stated']) ||
    [
      booking.whereCurrently ? `Current stage: ${booking.whereCurrently}` : '',
      booking.institutionOrOrg ? `Institution: ${booking.institutionOrOrg}` : '',
      booking.topic ? `Stated concern: ${booking.topic}` : ''
    ]
      .filter(Boolean)
      .join(' • ') ||
    UNAVAILABLE_TEXT;

  const interpretationsFromNotes =
    extractTaggedSection(cleanNotes, [
      'Mentor Interpretation',
      'Interpretations',
      'Observations',
      'Mentor Notes'
    ]) ||
    (booking.notes ? booking.notes.trim() : '') ||
    UNAVAILABLE_TEXT;

  // 5. Goals or actions agreed upon by the student
  const agreedActions =
    (booking.actionAgreed && booking.actionAgreed.trim()) ||
    extractTaggedSection(cleanNotes, ['Agreed Action', '7-Day Action', 'Next Step', 'Action']) ||
    UNAVAILABLE_TEXT;

  // 6. Progress reported on actions from the previous session
  let progressFromPrevious = UNAVAILABLE_TEXT;
  if (previousBooking) {
    const parts = [];
    if (previousBooking.actionAgreed) {
      parts.push(
        `Previous Session #${previousBooking.sessionNumber || 1} Action: "${previousBooking.actionAgreed}" (Status: ${
          previousBooking.actionStatus || 'not-started'
        })`
      );
    }
    if (previousBooking.studentReflection) {
      parts.push(`Student Reflection: "${previousBooking.studentReflection}"`);
    }
    if (parts.length > 0) {
      progressFromPrevious = parts.join(' — ');
    }
  } else {
    progressFromPrevious = 'Not applicable — this is the first recorded session for this student.';
  }

  // 7. Unresolved questions and topics to revisit
  const unresolvedQuestions =
    extractTaggedSection(cleanNotes, [
      'Unresolved',
      'Unresolved Questions',
      'To Revisit',
      'Open Questions',
      'Follow Up'
    ]) ||
    (booking.feedback ? booking.feedback.trim() : '') ||
    UNAVAILABLE_TEXT;

  // 8. Suggested opening questions for the next session
  const suggestedOpeningQuestions = [];
  if (agreedActions && agreedActions !== UNAVAILABLE_TEXT) {
    suggestedOpeningQuestions.push(
      `How did trying out your 7-day step ("${agreedActions.slice(0, 90)}") go over the past week?`
    );
  }
  if (unresolvedQuestions && unresolvedQuestions !== UNAVAILABLE_TEXT) {
    suggestedOpeningQuestions.push(
      `Last time we noted "${unresolvedQuestions.slice(0, 90)}" to revisit — how are you thinking about that today?`
    );
  }
  if (booking.topic) {
    suggestedOpeningQuestions.push(
      `What has shifted for you regarding "${booking.topic.slice(0, 80)}" since our Session #${
        booking.sessionNumber || 1
      } conversation?`
    );
  }
  if (suggestedOpeningQuestions.length === 0) {
    suggestedOpeningQuestions.push(
      'What has been on your mind since our last conversation, and what would make today most useful for you?'
    );
  }

  // 9. Short private mentor preparation brief
  const prepBriefParts = [
    `Session #${booking.sessionNumber || 1} (${sourceType.replace(/_/g, ' ')}) with ${booking.name}.`,
    booking.topic ? `Primary focus: ${booking.topic.slice(0, 140)}.` : '',
    agreedActions !== UNAVAILABLE_TEXT
      ? `Check in on agreed 7-day action: ${agreedActions.slice(0, 140)}.`
      : 'No 7-day action was recorded yet; establish a concrete 7-day next step in the upcoming session.'
  ].filter(Boolean);

  return {
    goalsAndConcernsDiscussed: explicitGoals,
    keyTopicsAndPerspectives: keyPerspectives,
    importantObservations: {
      factualStatements: factualFromNotes,
      mentorInterpretations: interpretationsFromNotes
    },
    agreedActions,
    progressFromPreviousSession: progressFromPrevious,
    unresolvedQuestions,
    suggestedOpeningQuestions,
    privateMentorPrepBrief: prepBriefParts.join(' ')
  };
}

/**
 * Optional Gemini API Structured Summary (Used only if GEMINI_API_KEY is configured AND consent is recorded)
 */
async function tryGeminiStructuredSummary({
  booking,
  previousBooking,
  rawNotesText
}) {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!geminiKey || !booking.aiNotesConsent) return null;

  const prompt = [
    'You are a careful, neutral assistant for Unfoldinn, a human-led student mentoring platform.',
    'Summarize the provided session notes/transcript into strict JSON with the exact keys below.',
    'CRITICAL RULES:',
    '- NEVER invent student statements, diagnoses, emotions, commitments, or progress.',
    '- Distinguish factual statements from mentor interpretations.',
    `- If any field is not explicitly present in the input, set its value to "${UNAVAILABLE_TEXT}".`,
    '- Do NOT use the data for any purpose other than this JSON output.',
    '',
    `Student Name: ${booking.name}`,
    `Session Number: ${booking.sessionNumber || 1}`,
    `Intake Topic: ${booking.topic || 'Unavailable'}`,
    `Desired Goal: ${booking.usefulGoal || 'Unavailable'}`,
    `Agreed 7-Day Action Field: ${booking.actionAgreed || 'Unavailable'}`,
    `Shared Mentor Notes Field: ${booking.sharedNotes || 'Unavailable'}`,
    `Private Mentor Notes Field: ${booking.notes || 'Unavailable'}`,
    previousBooking
      ? `Previous Session #${previousBooking.sessionNumber || 1} Agreed Action: ${
          previousBooking.actionAgreed || 'None'
        } (Status: ${previousBooking.actionStatus || 'not-started'}, Student Reflection: ${
          previousBooking.studentReflection || 'None'
        })`
      : 'Previous Session: None (First session)',
    `Raw Session Notes / Transcript:\n${rawNotesText || 'None'}`,
    '',
    'Return ONLY valid JSON matching:',
    JSON.stringify({
      goalsAndConcernsDiscussed: 'string',
      keyTopicsAndPerspectives: 'string',
      importantObservations: {
        factualStatements: 'string',
        mentorInterpretations: 'string'
      },
      agreedActions: 'string',
      progressFromPreviousSession: 'string',
      unresolvedQuestions: 'string',
      suggestedOpeningQuestions: ['string'],
      privateMentorPrepBrief: 'string'
    })
  ].join('\n');

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json'
          }
        })
      }
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!textOut) return null;
    const parsed = JSON.parse(textOut);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch (err) {
    console.warn('[SessionSummaryService] Optional Gemini parse fallback to deterministic:', err.message);
    return null;
  }
}

/**
 * Generate or update the structured post-session summary for a booking.
 * - Priority order of sources:
 *   1. Google Meet-generated notes (`meetNotesText`)
 *   2. Google Meet transcript (`meetTranscriptText`)
 *   3. Mentor-entered session notes (`mentorNotesText` or `booking.notes` / `booking.sharedNotes`)
 */
async function generateSessionSummaryForBooking(
  bookingId,
  {
    meetNotesText = '',
    meetTranscriptText = '',
    mentorNotesText = '',
    forceRegenerate = false
  } = {}
) {
  const booking = await prisma.booking.findUnique({ where: { id: String(bookingId) } });
  if (!booking) {
    const err = new Error('Booking not found');
    err.statusCode = 404;
    throw err;
  }

  // Determine input source based on availability and participant consent
  let sourceType = 'mentor_notes';
  let combinedRawInput = '';

  const canUseAiTranscriptSources = Boolean(booking.aiNotesConsent);

  if (canUseAiTranscriptSources && meetNotesText && String(meetNotesText).trim()) {
    sourceType = 'google_meet_notes';
    combinedRawInput = String(meetNotesText).trim();
  } else if (canUseAiTranscriptSources && meetTranscriptText && String(meetTranscriptText).trim()) {
    sourceType = 'google_meet_transcript';
    combinedRawInput = String(meetTranscriptText).trim();
  } else {
    sourceType = 'mentor_notes';
    combinedRawInput = [
      mentorNotesText ? String(mentorNotesText).trim() : '',
      booking.sharedNotes ? `Shared Summary: ${booking.sharedNotes}` : '',
      booking.notes ? `Mentor Notes: ${booking.notes}` : '',
      booking.actionAgreed ? `Agreed Action: ${booking.actionAgreed}` : '',
      booking.feedback ? `Outcome/Feedback: ${booking.feedback}` : ''
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  const hashPayload = `${sourceType}||${combinedRawInput}||${booking.topic || ''}||${
    booking.actionAgreed || ''
  }||${booking.sharedNotes || ''}||${booking.notes || ''}`;
  const sourceHash = crypto.createHash('sha256').update(hashPayload).digest('hex');

  // Check if an identical summary is already generated (prevents duplicate processing)
  const existingSummary = await prisma.sessionSummary.findUnique({
    where: { bookingId: booking.id }
  });
  if (
    existingSummary &&
    !forceRegenerate &&
    existingSummary.sourceHash === sourceHash &&
    ['ready', 'reviewed'].includes(existingSummary.status)
  ) {
    return {
      summary: withId(existingSummary),
      deduplicated: true
    };
  }

  // Find immediate previous session for this student to report progress on previous actions
  const participantKey = computeParticipantKey(booking);
  const orFilters = [];
  if (booking.studentId) orFilters.push({ studentId: booking.studentId });
  if (booking.email) {
    orFilters.push({ email: { equals: booking.email.toLowerCase(), mode: 'insensitive' } });
  }
  if (booking.phone) {
    const digits = String(booking.phone).replace(/[^0-9]/g, '').slice(-10);
    if (digits.length === 10) orFilters.push({ phone: { endsWith: digits } });
  }

  const previousBooking =
    orFilters.length > 0
      ? await prisma.booking.findFirst({
          where: {
            id: { not: booking.id },
            OR: orFilters,
            status: { not: 'cancelled' },
            createdAt: { lt: booking.createdAt || new Date() }
          },
          orderBy: { createdAt: 'desc' }
        })
      : null;

  const mentorProfileId = booking.mentorProfileId || (await getDefaultMentorProfileId());

  // Mark summary as processing
  await prisma.booking.update({
    where: { id: booking.id },
    data: { summaryStatus: 'processing' }
  });

  try {
    let structured = await tryGeminiStructuredSummary({
      booking,
      previousBooking,
      rawNotesText: combinedRawInput
    });
    let generationMethod = 'gemini_assisted';

    if (!structured) {
      structured = buildDeterministicSummary({
        booking,
        previousBooking,
        rawNotesText: combinedRawInput,
        sourceType
      });
      generationMethod = 'deterministic_structured';
    }

    const summaryPayload = {
      studentId: booking.studentId,
      mentorProfileId,
      participantKey,
      studentName: booking.name,
      studentEmail: booking.email || '',
      sessionNumber: booking.sessionNumber || 1,
      sessionDate: booking.scheduledStartAt || booking.preferredDate || booking.createdAt || new Date(),
      status: existingSummary?.status === 'reviewed' ? 'reviewed' : 'ready',
      sourceType,
      consentRecorded: Boolean(booking.aiNotesConsent),
      consentMode: booking.aiNotesConsent ? 'ai_notes_consented' : 'mentor_notes_fallback',
      rawSourceTextEncrypted: combinedRawInput,
      sourceHash,
      goalsAndConcernsDiscussed:
        structured.goalsAndConcernsDiscussed || UNAVAILABLE_TEXT,
      keyTopicsAndPerspectives:
        structured.keyTopicsAndPerspectives || UNAVAILABLE_TEXT,
      importantObservations: {
        factualStatements:
          structured.importantObservations?.factualStatements || UNAVAILABLE_TEXT,
        mentorInterpretations:
          structured.importantObservations?.mentorInterpretations || UNAVAILABLE_TEXT
      },
      agreedActions: structured.agreedActions || UNAVAILABLE_TEXT,
      progressFromPreviousSession:
        structured.progressFromPreviousSession || UNAVAILABLE_TEXT,
      unresolvedQuestions: structured.unresolvedQuestions || UNAVAILABLE_TEXT,
      suggestedOpeningQuestions: Array.isArray(structured.suggestedOpeningQuestions)
        ? structured.suggestedOpeningQuestions
        : [],
      privateMentorPrepBrief:
        structured.privateMentorPrepBrief || UNAVAILABLE_TEXT,
      generationMethod,
      lastError: null
    };

    const summaryDoc = await prisma.sessionSummary.upsert({
      where: { bookingId: booking.id },
      create: {
        bookingId: booking.id,
        ...summaryPayload
      },
      update: summaryPayload
    });

    await prisma.booking.update({
      where: { id: booking.id },
      data: { summaryStatus: summaryDoc.status }
    });

    return {
      summary: withId(summaryDoc),
      deduplicated: false
    };
  } catch (err) {
    await prisma.booking
      .update({
        where: { id: booking.id },
        data: { summaryStatus: 'failed' }
      })
      .catch(() => null);

    await prisma.sessionSummary
      .upsert({
        where: { bookingId: booking.id },
        create: {
          bookingId: booking.id,
          studentId: booking.studentId,
          mentorProfileId,
          participantKey,
          studentName: booking.name,
          status: 'failed',
          lastError: err.message
        },
        update: {
          participantKey,
          studentName: booking.name,
          status: 'failed',
          lastError: err.message
        }
      })
      .catch(() => null);

    throw err;
  }
}

/**
 * Review, edit, correct, and approve a SessionSummary (Mentor / Admin Only)
 */
async function updateAndApproveSessionSummary(bookingId, updates = {}, adminId = null) {
  let summary = await prisma.sessionSummary.findUnique({
    where: { bookingId: String(bookingId) }
  });
  if (!summary) {
    const gen = await generateSessionSummaryForBooking(bookingId, {
      mentorNotesText: updates.mentorNotesText || ''
    });
    summary = gen.summary;
  }

  const updateData = {};
  const allowedFields = [
    'goalsAndConcernsDiscussed',
    'keyTopicsAndPerspectives',
    'agreedActions',
    'progressFromPreviousSession',
    'unresolvedQuestions',
    'suggestedOpeningQuestions',
    'privateMentorPrepBrief'
  ];

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      updateData[field] = updates[field];
    }
  }

  // Support UI alias fields seamlessly
  if (updates.studentGoalsAndConcerns !== undefined) {
    updateData.goalsAndConcernsDiscussed = updates.studentGoalsAndConcerns;
  }
  if (updates.agreedStudentActions !== undefined) {
    updateData.agreedActions = updates.agreedStudentActions;
  }
  if (updates.unresolvedQuestionsToRevisit !== undefined) {
    updateData.unresolvedQuestions = updates.unresolvedQuestionsToRevisit;
  }
  if (updates.suggestedOpeningQuestionsNextSession !== undefined) {
    updateData.suggestedOpeningQuestions = Array.isArray(updates.suggestedOpeningQuestionsNextSession)
      ? updates.suggestedOpeningQuestionsNextSession
      : String(updates.suggestedOpeningQuestionsNextSession)
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
  }

  const currentObs =
    summary.importantObservations && typeof summary.importantObservations === 'object'
      ? { ...summary.importantObservations }
      : {};
  let obsChanged = false;

  if (updates.importantObservationsFacts !== undefined) {
    currentObs.factualStatements = updates.importantObservationsFacts;
    obsChanged = true;
  }
  if (updates.importantObservationsInterpretations !== undefined) {
    currentObs.mentorInterpretations = updates.importantObservationsInterpretations;
    obsChanged = true;
  }

  if (updates.importantObservations && typeof updates.importantObservations === 'object') {
    if (updates.importantObservations.factualStatements !== undefined) {
      currentObs.factualStatements = updates.importantObservations.factualStatements;
      obsChanged = true;
    }
    if (updates.importantObservations.mentorInterpretations !== undefined) {
      currentObs.mentorInterpretations = updates.importantObservations.mentorInterpretations;
      obsChanged = true;
    }
  }

  if (obsChanged) {
    updateData.importantObservations = currentObs;
  }

  if (updates.approve === true || updates.status === 'reviewed') {
    updateData.status = 'reviewed';
    updateData.isApproved = true;
    updateData.reviewedByAdminId = adminId ? String(adminId) : null;
    updateData.reviewedAt = new Date();
  }

  updateData.generationMethod = 'manual_mentor_edit';

  const updatedSummary = await prisma.sessionSummary.update({
    where: { id: summary.id },
    data: updateData
  });

  await prisma.booking.update({
    where: { id: String(bookingId) },
    data: { summaryStatus: updatedSummary.status }
  });

  return withId(updatedSummary);
}

/**
 * Build a concise Pre-Session Continuity Brief across all chronological sessions for a student
 * (Mentor / Admin Only)
 */
async function getStudentContinuityBrief(bookingId) {
  const targetBooking = await prisma.booking.findUnique({
    where: { id: String(bookingId) }
  });
  if (!targetBooking) {
    const err = new Error('Booking not found');
    err.statusCode = 404;
    throw err;
  }

  const orFilters = [];
  if (targetBooking.studentId) orFilters.push({ studentId: targetBooking.studentId });
  if (targetBooking.email) {
    orFilters.push({ email: { equals: targetBooking.email.toLowerCase(), mode: 'insensitive' } });
  }
  if (targetBooking.phone) {
    const digits = String(targetBooking.phone).replace(/[^0-9]/g, '').slice(-10);
    if (digits.length === 10) orFilters.push({ phone: { endsWith: digits } });
  }

  const allBookings =
    orFilters.length > 0
      ? await prisma.booking.findMany({
          where: { OR: orFilters },
          orderBy: { createdAt: 'asc' }
        })
      : [targetBooking];

  const bookingIds = allBookings.map((b) => b.id);
  const summaries = await prisma.sessionSummary.findMany({
    where: { bookingId: { in: bookingIds } },
    orderBy: { sessionDate: 'asc' }
  });

  const summaryByBookingId = new Map(summaries.map((s) => [String(s.bookingId), withId(s)]));

  const chronologicalTimeline = allBookings.map((b, index) => {
    const s = summaryByBookingId.get(String(b.id)) || null;
    return {
      bookingId: b.id,
      sessionNumber: b.sessionNumber || index + 1,
      date: b.scheduledStartAt || b.preferredDate || b.createdAt,
      status: b.status,
      topic: b.topic || b.concern || '',
      actionAgreed: b.actionAgreed || s?.agreedActions || '',
      actionStatus: b.actionStatus || 'not-started',
      studentReflection: b.studentReflection || '',
      meetingLink: b.meetingLink || null,
      summaryStatus: b.summaryStatus || (s ? s.status : 'none'),
      summary: s
    };
  });

  const previousSessions = chronologicalTimeline.filter(
    (item) => String(item.bookingId) !== String(targetBooking.id)
  );
  const lastSession =
    previousSessions.length > 0 ? previousSessions[previousSessions.length - 1] : null;

  const openActions = previousSessions
    .filter((s) => s.actionAgreed && s.actionAgreed !== UNAVAILABLE_TEXT && s.actionStatus !== 'done' && s.actionStatus !== 'completed')
    .map((s) => ({
      sessionNumber: s.sessionNumber,
      action: s.actionAgreed,
      status: s.actionStatus,
      studentReflection: s.studentReflection
    }));

  const unresolvedToRevisit = previousSessions
    .map((s) => s.summary?.unresolvedQuestions)
    .filter((q) => q && q !== UNAVAILABLE_TEXT);

  const suggestedOpeners =
    lastSession?.summary?.suggestedOpeningQuestions?.length > 0
      ? lastSession.summary.suggestedOpeningQuestions
      : lastSession?.actionAgreed
      ? [
          `In Session #${lastSession.sessionNumber}, you agreed to try: "${lastSession.actionAgreed}". How did that go?`
        ]
      : [
          `Welcome to Session #${targetBooking.sessionNumber || 1}. What would make our conversation today most valuable for you?`
        ];

  const currentSummaryObj = summaryByBookingId.get(String(targetBooking.id)) || null;
  const latestPreviousSummary = lastSession?.summary || null;

  return {
    studentName: targetBooking.name,
    studentEmail: targetBooking.email || '',
    studentPhone: targetBooking.phone || '',
    totalSessionsCount: chronologicalTimeline.length,
    totalPreviousSessions: previousSessions.length,
    currentBookingSummary: currentSummaryObj,
    currentSummary: currentSummaryObj,
    latestSummary: latestPreviousSummary,
    priorCommitments: previousSessions
      .filter((s) => s.actionAgreed && s.actionAgreed !== UNAVAILABLE_TEXT)
      .map((s) => ({
        sessionNumber: s.sessionNumber,
        actionAgreed: s.actionAgreed,
        actionStatus: s.actionStatus,
        studentReflection: s.studentReflection
      })),
    continuityPrepBrief: {
      isReturningStudent: previousSessions.length > 0,
      lastSessionDate: lastSession ? lastSession.date : null,
      lastSessionTopic: lastSession ? lastSession.topic : null,
      lastMentorPrepBrief: lastSession?.summary?.privateMentorPrepBrief || null,
      openCommitments: openActions,
      unresolvedQuestionsToRevisit: unresolvedToRevisit,
      suggestedOpeningQuestions: suggestedOpeners
    },
    chronologicalTimeline
  };
}

module.exports = {
  UNAVAILABLE_TEXT,
  generateSessionSummaryForBooking,
  updateAndApproveSessionSummary,
  getStudentContinuityBrief
};
