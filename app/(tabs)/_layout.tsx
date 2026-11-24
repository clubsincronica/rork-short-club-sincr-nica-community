import { Tabs } from 'expo-router';
import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Home, Briefcase, MessageCircle, User, Users, Shield } from '@/components/SmartIcons';
import { Colors } from '@/constants/colors';
import { useUser } from '@/hooks/user-store';

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { currentUser } = useUser();
  const isSuperUser = currentUser?.role === 'superuser';

  const tabScreens = [
    <Tabs.Screen
      key="discover"
      name="discover"
      options={{
        title: 'Descubrir',
        tabBarIcon: ({ color, size }) => <Home color={color} size={size} />,
      }}
    />,
    <Tabs.Screen
      key="near-me"
      name="near-me"
      options={{
        title: 'Comunidad',
        tabBarIcon: ({ color, size }) => <Users color={color} size={size} />,
      }}
    />,
    <Tabs.Screen
      key="messages"
      name="messages"
      options={{
        title: 'Mensajes',
        tabBarIcon: ({ color, size }) => <MessageCircle color={color} size={size} />,
      }}
    />,
    <Tabs.Screen
      key="services"
      name="services"
      options={{
        title: 'Servicios',
        tabBarIcon: ({ color, size }) => <Briefcase color={color} size={size} />,
      }}
    />,
    <Tabs.Screen
      key="profile"
      name="profile"
      options={{
        title: 'Perfil',
        tabBarIcon: ({ color, size }) => <User color={color} size={size} />,
      }}
    />,
  ];

  // La tab Admin solo existe para usuarios con rol superuser.
  if (isSuperUser) {
    tabScreens.push(
      <Tabs.Screen
        key="admin"
        name="admin"
        options={{
          title: 'Admin',
          tabBarIcon: ({ color, size }) => <Shield color={color} size={size} />,
        }}
      />
    );
  }

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: Colors.accent,
        tabBarInactiveTintColor: Colors.textMuted,
        headerShown: false,
        tabBarStyle: {
          backgroundColor: Colors.primary,
          borderTopWidth: 1,
          borderTopColor: Colors.surfaceBorder,
          paddingBottom: insets.bottom,
          height: 60 + insets.bottom,
        },
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '600',
          marginTop: 4,
        },
      }}
    >
      {tabScreens}
    </Tabs>
  );
}
