import React from 'react';
import { StepsContainer, StepsItem, StepsList, StepsNav, StepsProgress, StepsRoot } from '../../components/ui/steps.tsx';
import { FOREST_DEEP, LINE, SANS, SERIF } from './clientTheme';

// Progress header for the booking flow, shared by the step-by-step booking
// page (/book), the room booking page (/book/:roomId) and group bookings.
// Built on the Steps component (src/components/ui/steps.tsx): "Step 2 of 4",
// a progress bar, and the steps in a row. Finished steps can be clicked to
// go back to them.
export const BOOKING_STEPS = ['Your stay', 'Room', 'Details', 'Review & pay'];

// Resort green for the progress bar (Tailwind's "primary" is an HSL triple).
const FOREST_HSL = '89 18% 23%';

export default function BookingSteps({ current, onStep, style, steps = BOOKING_STEPS }) {
  const active = Math.min(Math.max(current, 0), steps.length - 1);
  return (
    <nav aria-label="Booking steps" className="booking-steps" style={{ marginBottom: 24, fontFamily: SANS, '--primary': FOREST_HSL, ...style }}>
      <style>{`
        /* StepsRoot fills its parent's height; here it should only be as tall as it needs. */
        .booking-steps > div { height: auto; }
        .booking-steps [data-status] { flex: 0 0 auto; }
        .booking-steps [data-status] svg { flex: none; }
        /* Phones: just "Step 1 of 4", the step's name and the bar. The row
           of step dots only repeated the same thing. */
        @media (max-width: 640px) {
          .booking-steps .booking-steps-list { display: none !important; }
          .booking-steps .booking-steps-bar { padding-bottom: 14px !important; }
        }
      `}</style>
      <StepsRoot activeStep={active} totalSteps={steps.length} onStepChange={onStep} variant="wizard">
        <StepsContainer className="bg-panel shadow-sm" style={{ border: `1px solid ${LINE}`, borderRadius: 16 }}>
          <StepsNav
            style={{ border: 0, padding: '16px 20px 8px' }}
            title={<span style={{ color: FOREST_DEEP, font: `500 20px/1.2 ${SERIF}` }}>{steps[active]}</span>}
          />
          <StepsProgress className="booking-steps-bar" style={{ padding: '0 20px' }} />
          <StepsList className="booking-steps-list overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ padding: '12px 20px 16px', gap: 20 }}>
            {steps.map(label => (
              <StepsItem key={label} label={<span className="text-[13px]">{label}</span>} />
            ))}
          </StepsList>
        </StepsContainer>
      </StepsRoot>
    </nav>
  );
}
