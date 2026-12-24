import { installNavigation } from '@/src/lib/navigation/history';

// Runs before hydration, so the router's very first history write is already covered.
installNavigation();
