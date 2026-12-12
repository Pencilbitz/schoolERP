import { getMappingWorkspace } from '@/features/academic-setup/teacher-mapping-queries';

import { MappingScreen } from '../components/MappingScreen';

export default async function TeacherWisePage() {
  const data = await getMappingWorkspace();

  return <MappingScreen data={data} tab="teacher" />;
}
