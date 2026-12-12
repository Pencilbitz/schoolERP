import { getMappingWorkspace } from '@/features/academic-setup/teacher-mapping-queries';

import { MappingScreen } from '../components/MappingScreen';

export default async function ClassSectionWisePage() {
  const data = await getMappingWorkspace();

  return <MappingScreen data={data} tab="class-section" />;
}
