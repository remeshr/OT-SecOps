import { Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Page } from '@/components/app/page';
import { EmptyState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export default function NotFound() {
  return (
    <Page title="Page not found" track={false}>
      <Card>
        <EmptyState icon={<Compass />} title="We couldn’t find that page" description="The link may be outdated, or the page may have moved. Use search (Ctrl K) or return to the dashboard."
          action={<Button asChild><Link to="/">Back to dashboard</Link></Button>} />
      </Card>
    </Page>
  );
}
