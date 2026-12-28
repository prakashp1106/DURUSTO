import React from 'react';
import { Dialog } from './ui';
import { useDurusto } from '../context/DurustoContext';
import { ContactUsSection } from './ContactUsSection';

/**
 * Accessible global Contact Us dialog accessible from navigation, footer,
 * Help Centre, Feedback modal, and account workspaces for all roles.
 */
export const ContactUsModal: React.FC = () => {
  const { contactUsOpen, closeContactUs } = useDurusto();

  return (
    <Dialog
      open={contactUsOpen}
      onClose={closeContactUs}
      title="Contact Us"
      description="We're here to listen, help and make your DURUSTO experience better."
      maxWidthClass="max-w-4xl"
      variant="fullscreen-mobile"
      closeLabel="Close Contact Us"
    >
      <ContactUsSection compact hideHeader onNavigateAway={closeContactUs} />
    </Dialog>
  );
};
