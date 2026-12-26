import {
  User, Shield, ShieldCheck, Settings, AlertTriangle,
  FileText, Stethoscope, Droplet, FileHeart,
  Truck, CreditCard, RefreshCw, Tag,
  Users, MapPin, KeyRound, Trash2,
} from "lucide-react";
import { ReactNode } from "react";
import { COMPANY, POLICY_LAST_UPDATED } from "@/lib/company";
import { SUPPORT_HOURS, SUPPORT_PHONE_DISPLAY } from "@/lib/support-contact";
import { REFUND_RULE } from "../../supabase/functions/_shared/consultMoney";

export type PolicyCategory = {
  id: string;
  title: string;
  policies: Policy[];
};

export type Policy = {
  id: string;
  title: string;
  subtitle: string;
  icon: any; // Lucide icon
  lastUpdated: string;
  content: ReactNode;
};

type Section = { h: string; p: ReactNode[] };

/** One policy page: numbered sections of short paragraphs. */
const doc = (sections: Section[]) => (
  <div className="space-y-6 text-sm text-slate-600 leading-relaxed">
    {sections.map((s, i) => (
      <section key={s.h}>
        <h3 className="text-base font-bold text-slate-900 mb-2">{i + 1}. {s.h}</h3>
        <div className="space-y-2">
          {s.p.map((para, j) => <p key={j}>{para}</p>)}
        </div>
      </section>
    ))}
  </div>
);

/** Where to send a complaint (India's IT Rules, DPDP Act and E-Commerce Rules). No officer is named yet: see COMPANY. */
export const grievanceSection: Section = {
  h: "Complaints & Contact",
  p: [
    "For any complaint or question about your data, a booking or this policy, contact us:",
    <>{COMPANY.legalName}, {COMPANY.address}.</>,
    <>Email: <b>{COMPANY.email}</b> · Phone and WhatsApp: <b>{SUPPORT_PHONE_DISPLAY}</b> ({SUPPORT_HOURS}). You can also raise a ticket from Help &amp; Support in the app.</>,
    "We acknowledge every complaint within 48 hours and aim to resolve it within 30 days.",
  ],
};

const page = (id: string, title: string, subtitle: string, icon: any, sections: Section[], withGrievance = false): Policy => ({
  id,
  title,
  subtitle,
  icon,
  lastUpdated: POLICY_LAST_UPDATED,
  content: doc(withGrievance ? [...sections, grievanceSection] : sections),
});

export const POLICY_CATEGORIES: PolicyCategory[] = [
  {
    id: "general",
    title: "GENERAL",
    policies: [
      page("user-terms", "User Terms & Conditions", "Terms that apply when using BloodLyn", User, [
        { h: "Who we are", p: [
          <>{COMPANY.appName} is run by <b>{COMPANY.legalName}</b>, {COMPANY.address}. By creating an account or using the app you agree to these terms.</>,
          "BloodLyn is a platform that connects you with independent diagnostic labs and doctors. The labs collect samples, run the tests and issue the reports; the doctors give the consultations. BloodLyn itself does not run tests or give medical advice.",
        ]},
        { h: "Eligibility", p: [
          "You must be 18 or older to create an account. You may book for family members, including children, only with their permission, or as their parent or guardian.",
        ]},
        { h: "Your account", p: [
          "You sign in with your email and password or with Google. Keep your password private; you are responsible for activity on your account. Tell us at once if you think someone else has used it.",
          "Give correct details for yourself and the people you book for (name, age, gender, phone and address). Wrong details can delay collection or put the wrong name on a report.",
        ]},
        { h: "Bookings", p: [
          "A booking is a request to the lab you choose. It is confirmed only when the lab accepts it. The lab may decline or cancel a booking (for example if it can't serve your area or time), or suggest another time; you will be told and can accept the new time or book the same tests at another lab.",
          "Prices, preparation (such as fasting) and report times are set by each lab and shown before you book.",
        ]},
        { h: "Payment", p: [
          "Lab tests: nothing is charged online at present. You pay the lab the amount shown at checkout, at your home after the sample is collected: by cash, or by scanning the lab's QR code.",
          "Doctor consultations: the app shows before you book whether you pay online when booking or after the consultation. Refunds are explained in the Refund & Cancellation Policy.",
        ]},
        { h: "Fair use", p: [
          "Do not misuse the app: no false bookings, no abuse of sample collectors, lab or support staff, and no attempt to access other people's data or interfere with the service. We may suspend accounts that break these terms.",
        ]},
        { h: "Liability", p: [
          "Test results are the responsibility of the lab that issues the report, and medical advice is the responsibility of the doctor who gives it. To the extent the law allows, BloodLyn is not liable for a lab's or doctor's errors, but we will help you raise any complaint with them.",
        ]},
        { h: "Changes and law", p: [
          "We may update these terms; the date above shows the latest version. These terms are governed by the laws of India, and courts in West Bengal have jurisdiction.",
        ]},
      ], true),
      page("privacy-policy", "Privacy Policy", "How we collect, use and protect your data", Shield, [
        { h: "What we collect", p: [
          "Your name, email, phone, age, gender, addresses and PIN code; the family members you add; prescriptions you upload; your bookings, reports and support tickets; and the device information needed to send notifications.",
          "Health details (tests booked, prescriptions, reports) are sensitive personal data. We collect them only with your consent, given when you sign up and when you add a family member.",
        ]},
        { h: "Why we use it", p: [
          "Only to run your bookings: sending your booking to the lab you choose, sending a sample collector to your address, delivering your report, sending updates about your order, and answering your support requests. We do not sell your data and we do not use it for advertising.",
        ]},
        { h: "Who sees it", p: [
          "The lab you book sees the patient's details and the tests. The sample collector sees the name and the collection address. A doctor you book sees what is needed for the consultation. Phone calls between you and a collector go through BloodLyn, so neither side sees the other's number.",
          "We share data with authorities only when the law requires it.",
        ]},
        { h: "How long we keep it", p: [
          "While your account is open. If your account is deleted, your profile, addresses, family members, cart and saved prescriptions are deleted. Booking and report records are kept as long as the law requires for medical and tax records, and are not used for anything else.",
        ]},
        { h: "Your rights", p: [
          "You can see and correct your details in Profile. You can ask for a copy of your data, a correction, or deletion of your account from Help & Support (\"Want to delete account\") or by contacting us (details below). You can withdraw consent at any time; we may then be unable to provide bookings.",
        ]},
        { h: "Security", p: [
          "Data travels over encrypted connections and is stored with access rules so that each account can read only its own records. No system is perfectly secure; if a breach affects you, we will tell you and the authorities as the law requires.",
        ]},
      ], true),
      page("data-security", "Data & Security Policy", "How your information is stored and protected", ShieldCheck, [
        { h: "Storage", p: ["Your data is stored with our cloud database provider over encrypted connections. Each account can read only its own records."] },
        { h: "Access", p: ["Only the lab, collector or doctor handling your booking can see the details needed for it. BloodLyn staff access data only to resolve a booking or support request."] },
        { h: "Your part", p: ["Keep your password private and sign out on shared phones. BloodLyn will never ask for your password."] },
        { h: "If something goes wrong", p: ["If we find a breach that affects your data, we will tell you and the authorities as Indian law requires."] },
      ], true),
      page("cookies-policy", "Cookies & Tracking Policy", "Information about cookies and tracking technologies", Settings, [
        { h: "What the app stores", p: ["The app keeps your sign-in and a copy of recent data on your phone so it opens quickly. This is cleared when you log out."] },
        { h: "No advertising trackers", p: ["We don't use advertising cookies or sell tracking data. We record app errors (without your health details) only to fix problems."] },
      ]),
      page("disclaimer", "Disclaimer", "Important information about BloodLyn services", AlertTriangle, [
        { h: "Not medical advice", p: ["Information in the app about tests and health is general information, not medical advice. Please talk to a doctor about your results and before making any health decision."] },
        { h: "Labs and doctors", p: ["Tests are done and reports issued by independent labs; consultations are given by independent doctors. They are responsible for their own work."] },
        { h: "Emergencies", p: ["BloodLyn is not an emergency service. In an emergency call 112 or go to the nearest hospital."] },
      ]),
    ],
  },
  {
    id: "orders-services",
    title: "ORDERS & SERVICES",
    policies: [
      page("order-terms", "Order Terms & Conditions", "Rules that apply to every booking", FileText, [
        { h: "Placing a booking", p: ["Choose the tests, the lab, the patient, the address and a time that starts at least 30 minutes from now. Your booking goes to the lab and is confirmed when the lab accepts it."] },
        { h: "If the lab can't take it", p: ["If the lab declines or cancels, you'll get a message and can book the same tests at another lab in one tap. Nothing is charged.", "If the lab can't come at your time, it may suggest another time. You can accept the new time, or cancel for free."] },
        { h: "Changing or cancelling", p: ["You can cancel or move your booking from the order screen until the lab assigns a sample collector. A booking can be moved once, to the next day the lab has free times. Nothing is charged for a cancelled booking."] },
        { h: "Collection code", p: ["Share your collection code with the sample collector only after your sample is collected. It confirms the collection was done."] },
      ], true),
      page("diagnostic-policy", "Diagnostic Test Policy", "How lab tests are done", Droplet, [
        { h: "The lab's work", p: ["Each lab runs the tests and is responsible for its methods, equipment and results."] },
        { h: "Preparation", p: ["Follow the preparation shown for your test (for example fasting). Not following it can change your results."] },
        { h: "Repeat samples", p: ["Sometimes a lab needs a new sample (for example if the sample was damaged). The lab will contact you to arrange it."] },
      ]),
      page("home-sample-policy", "Home Sample Collection Policy", "What to expect at home collection", Truck, [
        { h: "The visit", p: ["A sample collector from your lab comes to your address in the chosen time. You can see their name and call them through the app; your number stays private."] },
        { h: "If no one comes", p: ["If no one comes, tap \"Sample collector didn't come?\" on your booking, from 30 minutes after your time ends. The booking is cancelled, nothing is charged, the lab is told, and you can book the same tests at another lab."] },
      ]),
      page("report-policy", "Report & Result Policy", "How you receive your report", FileHeart, [
        { h: "Getting your report", p: ["The lab uploads your report to the app. You'll get a notification and can view or download it in Reports."] },
        { h: "Understanding it", p: ["If any value is marked outside the normal range, please show your report to a doctor. Small changes are common."] },
        { h: "Questions about results", p: ["Questions about a result go to the lab that issued it. We can help you reach them through Help & Support."] },
      ]),
      page("doctor-consult-terms", "Doctor Consultation Terms", "Online consultations with doctors", Stethoscope, [
        { h: "The doctor", p: ["Doctors on BloodLyn are registered medical practitioners, checked by BloodLyn. The doctor is responsible for their advice and prescriptions."] },
        { h: "Consent", p: ["By booking you agree to an online consultation. The doctor may ask you to visit in person if a remote consultation isn't enough."] },
        { h: "Payment and refunds", p: [`If you pay online when booking: ${REFUND_RULE}`, "Please join when the doctor calls you. If the doctor calls and waits and you don't join, there is no refund. If something went wrong with your consultation, tell Help & Support within 24 hours."] },
        { h: "Not for emergencies", p: ["Online consultations are not for emergencies. Call 112 or go to the nearest hospital."] },
      ]),
      page("delivery-service-policy", "Delivery & Service Policy", "Where and when services are available", MapPin, [
        { h: "Service area", p: ["Services are available only at PIN codes served by labs on BloodLyn. The app shows only labs that serve your address."] },
        { h: "Timings", p: ["Collection times depend on each lab's working hours and free slots, shown when you book. You can book a time until 30 minutes before it starts."] },
      ]),
    ],
  },
  {
    id: "payments",
    title: "PAYMENTS & REFUNDS",
    policies: [
      page("payment-policy", "Payment Policy", "How you pay for bookings", CreditCard, [
        { h: "Lab tests: pay at collection", p: ["Nothing is charged online at present for lab tests. You pay the lab the amount shown at checkout, at your home after the sample is collected: by cash, or by scanning the lab's QR code."] },
        { h: "Doctor consultations", p: ["The app shows before you book whether you pay online when booking or after the consultation. When you pay online, BloodLyn holds the money and passes the doctor's share on after your consultation."] },
        { h: "What the price includes", p: ["The price shown at checkout includes the lab's test price, any home collection fee and the platform fee. There are no hidden charges."] },
      ], true),
      page("refund-policy", "Refund & Cancellation Policy", "Cancellations and refunds", RefreshCw, [
        { h: "Lab tests: cancelling", p: ["You can cancel until the lab assigns a sample collector. Since nothing is paid in advance, nothing is charged."] },
        { h: "Doctor consultations paid online", p: [REFUND_RULE, "If you don't join when the doctor calls you, there is no refund."] },
        { h: "Lab tests: refunds", p: ["If you paid at collection and the test could not be done (for example the lab couldn't process your sample and no repeat was possible), contact Help & Support and we will help you get your money back from the lab, which received it."] },
      ], true),
      page("offers-policy", "Offers Policy", "How lab offers work", Tag, [
        { h: "Lab offers", p: ["Some labs run offers. The offer's conditions (such as a minimum order) are shown in the app, and the discount is checked and applied at checkout."] },
        { h: "Changes", p: ["A lab may end or change an offer; the offer shown when you book is the one that applies to that booking."] },
      ]),
    ],
  },
  {
    id: "account",
    title: "ACCOUNT",
    policies: [
      page("family-member-policy", "Family Member Policy", "Booking for people you care for", Users, [
        { h: "Permission", p: ["Add a family member only with their permission. For a child under 18, you must be their parent or guardian."] },
        { h: "Their data", p: ["Their details and reports are kept in your account and treated with the same care as your own."] },
      ]),
      page("saved-address-policy", "Saved Address Policy", "How your addresses are used", MapPin, [
        { h: "Use", p: ["Your saved addresses are used only to send a sample collector to you, and are shared only with the lab and collector for that booking."] },
      ]),
      page("account-login-policy", "Account & Login Policy", "Signing in safely", KeyRound, [
        { h: "Signing in", p: ["Sign in with your email and password or with Google. BloodLyn will never ask for your password by phone or message."] },
      ]),
      page("account-deletion-policy", "Account Deletion Policy", "How to delete your BloodLyn account", Trash2, [
        { h: "How to ask", p: ["Open Help & Support in the app and choose \"Want to delete account\", or email us (details below). We will confirm it's you and delete the account within 30 days."] },
        { h: "What is deleted", p: ["Your profile, addresses, family members, cart and saved prescriptions. Booking and report records are kept only as long as the law requires for medical and tax records."] },
        { h: "Before deletion", p: ["Please finish or cancel any booking that is still waiting for sample collection."] },
      ], true),
    ],
  },
];

export const getPolicyById = (id: string): Policy | undefined => {
  for (const category of POLICY_CATEGORIES) {
    const policy = category.policies.find(p => p.id === id);
    if (policy) return policy;
  }
  return undefined;
};
