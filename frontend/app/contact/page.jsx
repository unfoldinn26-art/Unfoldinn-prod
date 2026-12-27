'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import PageHero from '../../components/ui/PageHero';
import Captcha from '../../components/Captcha';
import HoneypotField from '../../components/HoneypotField';
import { submitContact, submitInstitutionalEnquiry } from '../../lib/api';

const INTEREST_OPTIONS = [
  "Individual Mentoring", "Small-Group Conversations", 
  "Student Leadership", "Career/Higher-Ed Exposure", 
  "Parent Engagement", "School-to-Life Transition", 
  "Professional Exposure", "Student Development Insights"
];

export default function Contact() {
  const [activeTab, setActiveTab] = useState('general');
  const [status, setStatus] = useState({ type: '', message: '' });
  const [loading, setLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [hpWebsite, setHpWebsite] = useState('');
  const generalCaptchaRef = useRef(null);
  const instCaptchaRef = useRef(null);

  // General Form State
  const [generalForm, setGeneralForm] = useState({
    name: '', email: '', phone: '', subject: '', message: ''
  });

  // Institutional Form State
  const [instForm, setInstForm] = useState({
    institutionName: '', institutionType: 'school', contactPerson: '',
    designation: '', email: '', phone: '', city: '', state: '',
    studentStrength: '', enquiryNature: '', interestedIn: []
  });

  const handleTabSwitch = (nextTab) => {
    setActiveTab(nextTab);
    setStatus({ type: '', message: '' });
    setHpWebsite('');
    setCaptchaToken('');
    generalCaptchaRef.current?.reset();
    instCaptchaRef.current?.reset();
  };

  const handleGeneralSubmit = async (e) => {
    e.preventDefault();
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setStatus({ type: 'error', message: 'Please complete the "I am not a robot" verification before sending.' });
      return;
    }
    setLoading(true);
    setStatus({ type: '', message: '' });

    try {
      await submitContact({ ...generalForm, captchaToken, _hp_website: hpWebsite });
      setStatus({ type: 'success', message: 'Thank you. Your message has been received. We will get back to you shortly.' });
      setGeneralForm({ name: '', email: '', phone: '', subject: '', message: '' });
      setHpWebsite('');
      setCaptchaToken('');
      generalCaptchaRef.current?.reset();
    } catch (err) {
      console.error(err);
      setStatus({ type: 'error', message: err.message || 'Failed to send message. Please contact us directly via WhatsApp or phone.' });
      generalCaptchaRef.current?.reset();
    } finally {
      setLoading(false);
    }
  };

  const handleInstitutionalSubmit = async (e) => {
    e.preventDefault();
    if (process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY && !captchaToken) {
      setStatus({ type: 'error', message: 'Please complete the "I am not a robot" verification before submitting.' });
      return;
    }
    setLoading(true);
    setStatus({ type: '', message: '' });

    try {
      await submitInstitutionalEnquiry({ ...instForm, captchaToken, _hp_website: hpWebsite });
      setStatus({ type: 'success', message: 'Institutional enquiry submitted successfully. Mr. Deepak Sogani will reach out for a discovery conversation.' });
      setInstForm({
        institutionName: '', institutionType: 'school', contactPerson: '',
        designation: '', email: '', phone: '', city: '', state: '',
        studentStrength: '', enquiryNature: '', interestedIn: []
      });
      setHpWebsite('');
      setCaptchaToken('');
      instCaptchaRef.current?.reset();
    } catch (err) {
      console.error(err);
      setStatus({ type: 'error', message: err.message || 'Failed to submit enquiry. Please email or message us directly.' });
      instCaptchaRef.current?.reset();
    } finally {
      setLoading(false);
    }
  };

  const toggleInterest = (item) => {
    const slug = item.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    setInstForm(prev => {
      const exists = prev.interestedIn.includes(slug);
      return {
        ...prev,
        interestedIn: exists ? prev.interestedIn.filter(s => s !== slug) : [...prev.interestedIn, slug]
      };
    });
  };

  return (
    <div className="w-full">
      <PageHero
        breadcrumbs={[{ name: 'Contact', href: '/contact' }]}
        meta={['Get in Touch', 'Direct Channels', 'Jaipur, India']}
        title="Direct, human perspective."
        lede="Whether you are a student exploring next steps, a parent looking to support your child, or an institution evaluating our student development layer, we are here to talk."
        image="/images/approach/approach-4.webp"
        imageAlt="Warm mentoring conversation space"
      />

      {/* S2: Contact Channels */}
      <section className="page-x py-8 sm:py-12 md:py-16">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div className="rounded-[24px] border border-[#e5dfef] bg-white p-6 sm:p-7 flex flex-col justify-between min-h-[11rem] hover:border-[#b7a5d7] transition-colors">
            <span className="text-[12px] font-wix-text font-semibold uppercase tracking-[0.06em] text-[#765c9c]">Email</span>
            <div>
              <a href="mailto:unfoldinn26@gmail.com" className="font-wix-display text-[1.125rem] sm:text-[1.25rem] font-semibold text-[#29253a] hover:text-[#b56727] transition-colors block leading-snug break-all py-1">
                unfoldinn26@gmail.com
              </a>
              <Link href="/support" className="text-xs text-[#b56727] mt-2 block hover:underline font-wix-text font-medium py-0.5">
                Website Issues &amp; Support →
              </Link>
            </div>
          </div>

          <div className="rounded-[24px] border border-[#e5dfef] bg-[#f5f0ff] p-6 sm:p-7 flex flex-col justify-between min-h-[11rem] hover:border-[#b7a5d7] transition-colors">
            <span className="text-[12px] font-wix-text font-semibold uppercase tracking-[0.06em] text-[#765c9c]">WhatsApp</span>
            <div>
              <a href="https://wa.me/917737220724" target="_blank" rel="noopener noreferrer" className="font-wix-display text-[1.125rem] sm:text-[1.25rem] font-semibold text-[#29253a] hover:text-[#b56727] transition-colors block py-1">
                +91 77372 20724 ↗
              </a>
              <p className="text-xs text-[#686579] mt-2">Direct messaging</p>
            </div>
          </div>

          <div className="rounded-[24px] border border-[#e5dfef] bg-white p-6 sm:p-7 flex flex-col justify-between min-h-[11rem] hover:border-[#b7a5d7] transition-colors">
            <span className="text-[12px] font-wix-text font-semibold uppercase tracking-[0.06em] text-[#765c9c]">Phone</span>
            <div>
              <a href="tel:+917737220724" className="font-wix-display text-[1.125rem] sm:text-[1.25rem] font-semibold text-[#29253a] hover:text-[#b56727] transition-colors block py-1">
                +91 77372 20724
              </a>
              <p className="text-xs text-[#686579] mt-2">Mon–Sat, 10 AM – 6 PM IST</p>
            </div>
          </div>

          <div className="rounded-[24px] border border-[#e5dfef] bg-[#f5f0ff] p-6 sm:p-7 flex flex-col justify-between min-h-[11rem] hover:border-[#b7a5d7] transition-colors">
            <span className="text-[12px] font-wix-text font-semibold uppercase tracking-[0.06em] text-[#765c9c]">LinkedIn</span>
            <div>
              <a href="https://www.linkedin.com/in/deepak-sogani/" target="_blank" rel="noopener noreferrer" className="font-wix-display text-[1.125rem] sm:text-[1.25rem] font-semibold text-[#29253a] hover:text-[#b56727] transition-colors block py-1">
                Deepak Sogani ↗
              </a>
              <p className="text-xs text-[#686579] mt-2">Professional reflections &amp; alumni voices</p>
            </div>
          </div>
        </div>
      </section>

      {/* S3: Form Area */}
      <section className="border-t border-[#e5dfef] bg-[#f5f0ff]">
        <div className="page-x py-14 sm:py-20 md:py-24 max-w-4xl">
          {/* Tab Switcher */}
          <div role="tablist" aria-label="Contact enquiry type" className="flex flex-wrap items-center gap-2 mb-6 sm:mb-8">
            <button
              id="contact-tab-general"
              type="button"
              role="tab"
              aria-selected={activeTab === 'general'}
              aria-controls="contact-panel-general"
              onClick={() => handleTabSwitch('general')}
              className={`rounded-full px-5 py-2.5 min-h-[44px] text-xs font-wix-text font-semibold uppercase tracking-[0.05em] transition-colors duration-300 inline-flex items-center justify-center ${
                activeTab === 'general'
                  ? 'bg-[#29253a] text-white'
                  : 'border border-[#e5dfef] bg-white text-[#29253a] hover:border-[#29253a]'
              }`}
            >
              General Message
            </button>
            <button
              id="contact-tab-institutional"
              type="button"
              role="tab"
              aria-selected={activeTab === 'institutional'}
              aria-controls="contact-panel-institutional"
              onClick={() => handleTabSwitch('institutional')}
              className={`rounded-full px-5 py-2.5 min-h-[44px] text-xs font-wix-text font-semibold uppercase tracking-[0.05em] transition-colors duration-300 inline-flex items-center justify-center ${
                activeTab === 'institutional'
                  ? 'bg-[#29253a] text-white'
                  : 'border border-[#e5dfef] bg-white text-[#29253a] hover:border-[#29253a]'
              }`}
            >
              Institutional Partnership
            </button>
          </div>

          {/* Form Card */}
          <div className="rounded-[28px] border border-[#e5dfef] bg-white p-6 sm:p-8 md:p-12 shadow-[0_14px_40px_rgba(41,37,58,0.05)]">
            {status.message && (
              <div
                role={status.type === 'error' ? 'alert' : 'status'}
                className={`mb-6 sm:mb-8 p-4 rounded-xl text-sm ${
                  status.type === 'success' 
                    ? 'bg-paper-2 border border-line text-ink' 
                    : 'bg-signal-soft border border-signal/30 text-signal'
                }`}
              >
                {status.message}
              </div>
            )}

            {/* General Form */}
            {activeTab === 'general' && (
              <form id="contact-panel-general" role="tabpanel" aria-labelledby="contact-tab-general" onSubmit={handleGeneralSubmit} className="space-y-5 sm:space-y-6">
                <HoneypotField value={hpWebsite} onChange={(val) => setHpWebsite(val)} />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-general-name" className="field-label">Name <span className="text-signal">*</span></label>
                    <input 
                      id="contact-general-name"
                      type="text" 
                      required 
                      value={generalForm.name}
                      onChange={(e) => setGeneralForm({ ...generalForm, name: e.target.value })}
                      placeholder="Your full name"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-general-email" className="field-label">Email <span className="text-signal">*</span></label>
                    <input 
                      id="contact-general-email"
                      type="email" 
                      required 
                      value={generalForm.email}
                      onChange={(e) => setGeneralForm({ ...generalForm, email: e.target.value })}
                      placeholder="name@example.com"
                      className="field" 
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-general-phone" className="field-label">Phone <span className="text-muted font-normal">(Optional)</span></label>
                    <input 
                      id="contact-general-phone"
                      type="tel" 
                      value={generalForm.phone}
                      onChange={(e) => setGeneralForm({ ...generalForm, phone: e.target.value })}
                      placeholder="+91 98765 43210"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-general-subject" className="field-label">Subject <span className="text-signal">*</span></label>
                    <input 
                      id="contact-general-subject"
                      type="text" 
                      required
                      value={generalForm.subject}
                      onChange={(e) => setGeneralForm({ ...generalForm, subject: e.target.value })}
                      placeholder="e.g. Conversation inquiry"
                      className="field" 
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="contact-general-message" className="field-label">Message <span className="text-signal">*</span></label>
                  <textarea 
                    id="contact-general-message"
                    rows="4" 
                    required 
                    value={generalForm.message}
                    onChange={(e) => setGeneralForm({ ...generalForm, message: e.target.value })}
                    placeholder="How can we help you?"
                    className="field resize-none"
                  />
                </div>

                <Captcha
                  ref={generalCaptchaRef}
                  onVerify={setCaptchaToken}
                  onExpired={() => setCaptchaToken('')}
                />

                <div className="pt-2">
                  <button type="submit" disabled={loading} className="btn-editorial w-full sm:w-auto">
                    {loading ? 'Sending...' : 'Send Message'}
                  </button>
                </div>
              </form>
            )}

            {/* Institutional Form */}
            {activeTab === 'institutional' && (
              <form id="contact-panel-institutional" role="tabpanel" aria-labelledby="contact-tab-institutional" onSubmit={handleInstitutionalSubmit} className="space-y-5 sm:space-y-6">
                <HoneypotField value={hpWebsite} onChange={(val) => setHpWebsite(val)} />
                <div className="mb-6 sm:mb-8 border-b border-line pb-5 sm:pb-6">
                  <h2 className="font-serif text-[1.5rem] sm:text-[1.75rem] text-ink mb-2">Institutional Partnership Enquiry</h2>
                  <p className="text-xs sm:text-sm text-muted">For schools, colleges and universities interested in our 90-day pilot framework.</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-inst-name" className="field-label">Institution Name <span className="text-signal">*</span></label>
                    <input 
                      id="contact-inst-name"
                      type="text" 
                      required 
                      value={instForm.institutionName}
                      onChange={(e) => setInstForm({ ...instForm, institutionName: e.target.value })}
                      placeholder="e.g. DPS International / Modern College"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-inst-type" className="field-label">Institution Type</label>
                    <select 
                      id="contact-inst-type"
                      value={instForm.institutionType}
                      onChange={(e) => setInstForm({ ...instForm, institutionType: e.target.value })}
                      className="field bg-paper"
                    >
                      <option value="school">School (Senior Secondary)</option>
                      <option value="college">Undergraduate College</option>
                      <option value="university">University</option>
                      <option value="other">Other Educational Organization</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-inst-person" className="field-label">Contact Person <span className="text-signal">*</span></label>
                    <input 
                      id="contact-inst-person"
                      type="text" 
                      required 
                      value={instForm.contactPerson}
                      onChange={(e) => setInstForm({ ...instForm, contactPerson: e.target.value })}
                      placeholder="Name of Principal, Dean, or Coordinator"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-inst-designation" className="field-label">Designation</label>
                    <input 
                      id="contact-inst-designation"
                      type="text" 
                      value={instForm.designation}
                      onChange={(e) => setInstForm({ ...instForm, designation: e.target.value })}
                      placeholder="e.g. Dean of Student Welfare / Principal"
                      className="field" 
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-inst-email" className="field-label">Email <span className="text-signal">*</span></label>
                    <input 
                      id="contact-inst-email"
                      type="email" 
                      required 
                      value={instForm.email}
                      onChange={(e) => setInstForm({ ...instForm, email: e.target.value })}
                      placeholder="official.email@institution.edu"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-inst-phone" className="field-label">Phone <span className="text-signal">*</span></label>
                    <input 
                      id="contact-inst-phone"
                      type="tel" 
                      required 
                      value={instForm.phone}
                      onChange={(e) => setInstForm({ ...instForm, phone: e.target.value })}
                      placeholder="+91 98765 43210"
                      className="field" 
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                  <div>
                    <label htmlFor="contact-inst-city" className="field-label">City, State</label>
                    <input 
                      id="contact-inst-city"
                      type="text" 
                      value={instForm.city}
                      onChange={(e) => setInstForm({ ...instForm, city: e.target.value })}
                      placeholder="e.g. Jaipur, Rajasthan"
                      className="field" 
                    />
                  </div>
                  <div>
                    <label htmlFor="contact-inst-strength" className="field-label">Approximate Student Strength</label>
                    <input 
                      id="contact-inst-strength"
                      type="text" 
                      value={instForm.studentStrength}
                      onChange={(e) => setInstForm({ ...instForm, studentStrength: e.target.value })}
                      placeholder="e.g. 500+ senior students"
                      className="field" 
                    />
                  </div>
                </div>

                <div>
                  <span className="field-label mb-3 block">Interested In (Select all that apply)</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                    {INTEREST_OPTIONS.map((item) => {
                      const slug = item.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                      return (
                        <label key={slug} className="flex items-center gap-3 text-xs md:text-sm text-ink-2 bg-paper-2 p-3 rounded-xl border border-line cursor-pointer hover:border-ink">
                          <input 
                            type="checkbox"
                            checked={instForm.interestedIn.includes(slug)}
                            onChange={() => toggleInterest(item)}
                            className="accent-[#5B4632] h-4 w-4" 
                          />
                          <span>{item}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="contact-inst-nature" className="field-label">Nature of Enquiry <span className="text-signal">*</span></label>
                  <textarea 
                    id="contact-inst-nature"
                    rows="4" 
                    required 
                    value={instForm.enquiryNature}
                    onChange={(e) => setInstForm({ ...instForm, enquiryNature: e.target.value })}
                    placeholder="Briefly describe what your institution is looking to achieve for your students."
                    className="field resize-none"
                  />
                </div>

                <Captcha
                  ref={instCaptchaRef}
                  onVerify={setCaptchaToken}
                  onExpired={() => setCaptchaToken('')}
                />

                <div className="pt-2">
                  <button type="submit" disabled={loading} className="btn-editorial w-full sm:w-auto">
                    {loading ? 'Submitting...' : 'Submit Institutional Enquiry'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="mt-12 sm:mt-16 text-center">
            <span className="meta">Jaipur, Rajasthan, India</span>
          </div>
        </div>
      </section>
    </div>
  );
}
