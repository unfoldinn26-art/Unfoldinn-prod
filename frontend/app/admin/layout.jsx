import AdminShell from '../../components/admin/AdminShell';

export const metadata = {
  title: {
    default: 'Admin Portal',
    template: '%s | Unfoldinn Admin'
  },
  robots: {
    index: false,
    follow: false,
    noarchive: true
  }
};

export default function AdminLayout({ children }) {
  return <AdminShell>{children}</AdminShell>;
}
