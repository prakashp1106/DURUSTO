import React from 'react';
import { Dialog } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { tr } from '../data/i18n';
import { ContactUsSection } from './ContactUsSection';

/**
 * Accessible global Contact Us dialog accessible from navigation, footer,
 * Help Centre, Feedback modal, and account workspaces for all roles.
 */
export const ContactUsModal: React.FC = () => {
  const { contactUsOpen, closeContactUs, lang } = useDurusto();

  return (
    <Dialog
      open={contactUsOpen}
      onClose={closeContactUs}
      title={tr(lang, 'contactUs')}
      description={tr(lang, 'ctSubtitle')}
      maxWidthClass="max-w-4xl"
      variant="fullscreen-mobile"
      closeLabel={tr(lang, 'ctClose')}
    >
      <ContactUsSection compact hideHeader onNavigateAway={closeContactUs} />
    </Dialog>
  );
};
