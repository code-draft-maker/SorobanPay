const fs = require('fs');
const path = require('path');

const CHECKLIST_PATH = path.resolve(__dirname, '../docs/wallet-recovery-checklist.md');
const SAFETY_DOC_PATH = path.resolve(__dirname, '../docs/wallet-account-switching-safety.md');

function validateChecklistContent(content) {
  const requiredSections = [
    'Account Switch Recovery',
    'Network Mismatch Recovery',
    'Pending Transaction Recovery',
  ];
  const missingSections = requiredSections.filter((section) => !content.includes(section));
  if (missingSections.length > 0) {
    return { valid: false, reason: `Missing sections: ${missingSections.join(', ')}` };
  }

  if (!/do not resubmit/i.test(content)) {
    return { valid: false, reason: 'Missing explicit do-not-resubmit guidance' };
  }

  if (!content.includes('In-App State') || !content.includes('Support Evidence')) {
    return { valid: false, reason: 'Missing In-App State or Support Evidence mapping' };
  }

  if (/S[A-Z2-7]{55}/.test(content)) {
    return { valid: false, reason: 'Detected potential Stellar secret key in documentation' };
  }

  return { valid: true };
}

describe('Wallet Recovery Checklist documentation', () => {
  test('contains all required recovery sections, do-not-resubmit guidance, and state/evidence columns', () => {
    const content = fs.readFileSync(CHECKLIST_PATH, 'utf8');
    expect(validateChecklistContent(content)).toEqual({ valid: true });
  });

  test('is linked from wallet-account-switching-safety.md', () => {
    const safetyDoc = fs.readFileSync(SAFETY_DOC_PATH, 'utf8');
    expect(safetyDoc).toContain('./wallet-recovery-checklist.md');
  });

  test('rejects incomplete or unsafe checklist content', () => {
    expect(validateChecklistContent('# Incomplete\nAccount Switch Recovery')).toEqual({
      valid: false,
      reason: 'Missing sections: Network Mismatch Recovery, Pending Transaction Recovery',
    });

    const withSecret = [
      'Account Switch Recovery',
      'Network Mismatch Recovery',
      'Pending Transaction Recovery',
      'Do not resubmit',
      'In-App State',
      'Support Evidence',
      'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ].join('\n');
    expect(validateChecklistContent(withSecret)).toEqual({
      valid: false,
      reason: 'Detected potential Stellar secret key in documentation',
    });
  });
});
