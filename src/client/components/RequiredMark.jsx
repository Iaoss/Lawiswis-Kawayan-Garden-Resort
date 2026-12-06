import React from 'react';

// Red asterisk after the label of a field the guest must fill in. Optional
// fields get no mark. The input itself carries `required` for screen readers.
export default function RequiredMark() {
  return <span aria-hidden="true" style={{ color: '#b91c1c', marginLeft: 3, fontWeight: 700 }}>*</span>;
}
