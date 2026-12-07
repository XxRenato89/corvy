import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { registerRootComponent } from 'expo';
import App from './App';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0b0e14', padding: 24, paddingTop: 64 }}>
          <Text style={{ color: '#f87171', fontSize: 18, fontWeight: '700', marginBottom: 8 }}>
            Error al iniciar corvyOS
          </Text>
          <ScrollView style={{ flex: 1, backgroundColor: '#151923', borderRadius: 10, padding: 12 }}>
            <Text style={{ color: '#e5e7eb', fontFamily: 'monospace', fontSize: 12 }}>
              {String(this.state.error?.stack || this.state.error?.message || this.state.error)}
            </Text>
          </ScrollView>
          <Pressable
            onPress={() => this.setState({ error: null })}
            style={{ marginTop: 16, backgroundColor: '#818cf8', padding: 14, borderRadius: 10, alignItems: 'center' }}
          >
            <Text style={{ color: '#0b0e14', fontWeight: '700' }}>Reintentar</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

function Root() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

registerRootComponent(Root);
